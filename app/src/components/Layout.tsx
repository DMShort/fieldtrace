import { NavLink, Outlet } from 'react-router-dom';
import { MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';

export default function Layout() {
  const { current, memberships, setCurrentCompany, hasModule, hasRole, signOut, mode, licence } = useSession();
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><span className="mark">◆</span> Fieldtrace</div>
        {memberships.length > 1 ? (
          <select value={current?.company_id} onChange={(e) => setCurrentCompany(e.target.value)}>
            {memberships.map((m) => <option key={m.company_id} value={m.company_id}>{m.company.name}</option>)}
          </select>
        ) : <div className="company">{current?.company.name}</div>}
        {mode !== 'hosted' && (!licence || licence.expired) && <span className="chip bad">{licence ? 'Licence expired · read-only' : 'No licence · read-only'}</span>}
        <button className="ghost" onClick={signOut}>Sign out</button>
      </header>
      <nav className="sidenav">
        <NavLink to="/" end>Dashboard</NavLink>
        <NavLink to="/jobs">Jobs</NavLink>
        <NavLink to="/people">Technicians</NavLink>
        <NavLink to="/clients">Clients</NavLink>
        <div className="navhead">Modules</div>
        {MODULES.map((m) => (
          <NavLink key={m.key} to={m.path} className={hasModule(m.key) ? '' : 'locked'}>
            {m.name}{!hasModule(m.key) && <span className="lock">🔒</span>}
          </NavLink>
        ))}
        {hasRole('admin') && <><div className="navhead">Admin</div><NavLink to="/setup">Company setup</NavLink><NavLink to="/audit">Audit trail</NavLink><NavLink to="/licence">Licence</NavLink></>}
      </nav>
      <main className="content"><Outlet /></main>
    </div>
  );
}
