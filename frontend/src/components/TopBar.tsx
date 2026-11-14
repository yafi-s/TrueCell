import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import { api } from '../api/client'
import { usePersona } from '../state/persona'
import { Avatar, Logo } from './bits'

export function TopBar() {
  const { persona, personas, personaId, setPersonaId } = usePersona()
  const navigate = useNavigate()
  const location = useLocation()
  const queryClient = useQueryClient()

  const reset = useMutation({
    mutationFn: api.reset,
    onSuccess: () => {
      queryClient.invalidateQueries()
      if (location.pathname.startsWith('/clinician/cases')) navigate('/clinician')
    },
  })

  const clinicians = personas.filter((p) => p.role === 'clinician')
  const patients = personas.filter((p) => p.role === 'patient')
  const isClinician = persona?.role === 'clinician'

  const switchTo = (id: string) => {
    const next = personas.find((p) => p.id === id)
    setPersonaId(id)
    if (!next) return
    // Land on the new persona's home unless we are on a page that works for both.
    const shared = location.pathname === '/' || location.pathname.startsWith('/model')
    if (!shared) navigate(next.role === 'clinician' ? '/clinician' : '/patient')
  }

  return (
    <header className="topbar">
      <div className="topbar-left">
        <Link to="/" aria-label="TrueCell home">
          <Logo />
        </Link>
        <nav className="topbar-nav">
          {isClinician ? (
            <>
              <NavLink to="/clinician" end>
                Worklist
              </NavLink>
              <NavLink to="/clinician/activity">Activity</NavLink>
            </>
          ) : (
            <NavLink to="/patient">My results</NavLink>
          )}
          <NavLink to="/model">Model</NavLink>
        </nav>
      </div>

      <div className="topbar-right">
        <span className="demo-flag mono" title="No login, no database: state lives in server memory">
          DEMO
        </span>
        <button
          className="btn ghost sm"
          onClick={() => reset.mutate()}
          disabled={reset.isPending}
          title="Restore the seeded demo cases"
        >
          {reset.isPending ? 'Resetting…' : 'Reset demo'}
        </button>
        <label className="persona-switch">
          {persona && <Avatar name={persona.name} size={24} />}
          <span className="persona-meta">
            <span className="persona-caption mono">Viewing as</span>
            <select value={personaId} onChange={(e) => switchTo(e.target.value)} aria-label="Viewing as">
              <optgroup label="Clinicians">
                {clinicians.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.title}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Patients">
                {patients.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · Patient
                  </option>
                ))}
              </optgroup>
            </select>
          </span>
        </label>
      </div>
    </header>
  )
}
