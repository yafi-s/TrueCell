import type { ReactNode } from 'react'
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import type { Role } from './api/types'
import { TopBar } from './components/TopBar'
import { Landing } from './pages/Landing'
import { ModelPage } from './pages/ModelPage'
import { ReportPage } from './pages/ReportPage'
import { ActivityLog } from './pages/clinician/ActivityLog'
import { CaseWorkspace } from './pages/clinician/CaseWorkspace'
import { ClinicianLayout, WorklistHome } from './pages/clinician/ClinicianLayout'
import { NewAnalysis } from './pages/clinician/NewAnalysis'
import { PatientCase } from './pages/patient/PatientCase'
import { PatientHome } from './pages/patient/PatientHome'
import { usePersona } from './state/persona'

export function App() {
  const { pathname } = useLocation()
  const bare = pathname.startsWith('/report/')
  return (
    <div className="app">
      {!bare && <TopBar />}
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/model" element={<ModelPage />} />
        <Route
          path="/clinician"
          element={
            <RoleGate role="clinician">
              <ClinicianLayout />
            </RoleGate>
          }
        >
          <Route index element={<WorklistHome />} />
          <Route path="new" element={<NewAnalysis />} />
          <Route path="cases/:caseId" element={<CaseWorkspace />} />
        </Route>
        <Route
          path="/clinician/activity"
          element={
            <RoleGate role="clinician">
              <ActivityLog />
            </RoleGate>
          }
        />
        <Route
          path="/patient"
          element={
            <RoleGate role="patient">
              <PatientHome />
            </RoleGate>
          }
        />
        <Route
          path="/patient/cases/:caseId"
          element={
            <RoleGate role="patient">
              <PatientCase />
            </RoleGate>
          }
        />
        <Route path="/report/:caseId" element={<ReportPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  )
}

/** Shows a switch prompt instead of a page meant for the other role (FR-2 in the UI). */
function RoleGate({ role, children }: { role: Role; children: ReactNode }) {
  const { persona, personas, setPersonaId } = usePersona()
  const navigate = useNavigate()
  if (!persona) return <div className="empty"><div className="spinner" /></div>
  if (persona.role === role) return <>{children}</>
  const fallback = personas.find((p) => p.role === role)
  return (
    <div className="empty" style={{ minHeight: '60vh' }}>
      <div className="eyebrow">Restricted</div>
      <h2 style={{ color: 'var(--text)', fontSize: 28 }}>
        This area is for {role === 'clinician' ? 'clinicians' : 'patients'}.
      </h2>
      <p>You are viewing as {persona.name}.</p>
      {fallback && (
        <button
          className="btn primary"
          onClick={() => {
            setPersonaId(fallback.id)
            navigate(role === 'clinician' ? '/clinician' : '/patient')
          }}
        >
          Switch to {fallback.name}
        </button>
      )}
    </div>
  )
}
