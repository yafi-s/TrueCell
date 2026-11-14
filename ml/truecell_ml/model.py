"""Classifier definition, Grad-CAM, and the inference pipeline used by precompute.py."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import torch
import torch.nn.functional as F
from torch import nn
from torchvision import models

INPUT_SIZE = (320, 240)  # width, height: keeps the 4:3 aspect of the source images
IMAGENET_MEAN = (0.485, 0.456, 0.406)
IMAGENET_STD = (0.229, 0.224, 0.225)
ARCHITECTURE = "EfficientNet-B0 (ImageNet-pretrained, fine-tuned)"


def build_model(num_classes: int, pretrained: bool = True) -> nn.Module:
    weights = models.EfficientNet_B0_Weights.IMAGENET1K_V1 if pretrained else None
    net = models.efficientnet_b0(weights=weights)
    in_features = net.classifier[1].in_features
    net.classifier = nn.Sequential(nn.Dropout(p=0.3), nn.Linear(in_features, num_classes))
    return net


def to_tensor(batch_uint8: torch.Tensor) -> torch.Tensor:
    """(N, H, W, 3) uint8 -> normalized (N, 3, H, W) float."""
    x = batch_uint8.permute(0, 3, 1, 2).float().div_(255)
    mean = torch.tensor(IMAGENET_MEAN, device=x.device).view(1, 3, 1, 1)
    std = torch.tensor(IMAGENET_STD, device=x.device).view(1, 3, 1, 1)
    return (x - mean) / std


@dataclass
class Prediction:
    probabilities: np.ndarray  # (num_classes,), temperature-scaled
    top: int
    cam: np.ndarray  # (H, W) in [0, 1] at the model input resolution


class GradCAM:
    """Grad-CAM (Selvaraju et al., 2017) on the last convolutional block."""

    def __init__(self, model: nn.Module, temperature: float = 1.0) -> None:
        self.model = model.eval()
        self.temperature = temperature
        self._acts: torch.Tensor | None = None
        self._grads: torch.Tensor | None = None
        layer = model.features[-1]
        layer.register_forward_hook(self._save_acts)

    def _save_acts(self, _module, _inp, out: torch.Tensor) -> None:
        self._acts = out
        if out.requires_grad:  # plain no-grad inference passes through untouched
            out.register_hook(self._save_grads)

    def _save_grads(self, grad: torch.Tensor) -> None:
        self._grads = grad

    def __call__(self, x: torch.Tensor) -> Prediction:
        self.model.zero_grad(set_to_none=True)
        with torch.enable_grad():
            logits = self.model(x)
            probs = F.softmax(logits / self.temperature, dim=1)[0]
            top = int(probs.argmax())
            logits[0, top].backward()
        assert self._acts is not None and self._grads is not None
        weights = self._grads.mean(dim=(2, 3), keepdim=True)
        cam = F.relu((weights * self._acts).sum(dim=1, keepdim=True))
        cam = F.interpolate(cam, size=x.shape[-2:], mode="bilinear", align_corners=False)[0, 0]
        cam = cam.detach().float().cpu().numpy()
        if cam.max() > 0:
            cam = cam / cam.max()
        return Prediction(probabilities=probs.detach().float().cpu().numpy(), top=top, cam=cam)


def fit_temperature(logits: torch.Tensor, labels: torch.Tensor) -> float:
    """Temperature scaling (Guo et al., 2017) on validation logits so that a
    reported 90% confidence means roughly 90% accuracy."""
    log_t = torch.zeros(1, requires_grad=True)
    opt = torch.optim.LBFGS([log_t], lr=0.1, max_iter=200)

    def closure():
        opt.zero_grad()
        loss = F.cross_entropy(logits / log_t.exp(), labels)
        loss.backward()
        return loss

    opt.step(closure)
    # Only ever soften. When validation is perfectly separated the NLL keeps
    # falling as T -> 0, which would push every probability to 100% and hide
    # exactly the uncertainty the confidence threshold is meant to surface.
    return float(log_t.detach().exp().clamp(1.0, 20.0))
