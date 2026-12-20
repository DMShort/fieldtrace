import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { MODULES } from '../lib/supabase';
import { useSession } from '../lib/session';
import { SyncChip } from './Offline';
import { useSyncStatus } from '../lib/offline';

export default function Layout() {
  const { current, memberships, setCurrentCompany, hasModule, hasRole, signOut, mode, licence, isVendor } = useSession();
  const loc = useLocation();
  const sync = useSyncStatus();
  const needsSetup = hasRole('admin') && !current?.company.setup_completed_at && loc.pathname !== '/setup';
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
        <SyncChip />
        <button className="ghost" onClick={() => { if (sync.pending && !confirm(`${sync.pending} change(s) made offline haven't synced yet. Signing out now keeps them on this device, but they won't send until you sign in again. Sign out anyway?`)) return; void signOut(); }}>Sign out</button>
      </header>
      <nav className="sidenav">
        <NavLink to="/" end>Dashboard</NavLink>
        <NavLink to="/jobs">Jobs</NavLink>
        <NavLink to="/schedule">{hasRole('admin', 'manager', 'office') ? 'Schedule' : 'My schedule'}</NavLink>
        <NavLink to="/people">Technicians</NavLink>
        <NavLink to="/clients">Clients</NavLink>
        <div className="navhead">Modules</div>
        {MODULES.map((m) => (
          <NavLink key={m.key} to={m.path} className={hasModule(m.key) ? '' : 'locked'}>
            {m.name}{!hasModule(m.key) && <span className="lock">🔒</span>}
          </NavLink>
        ))}
        {hasRole('admin', 'manager', 'reviewer') && <div className="navhead">Admin</div>}
        {hasRole('admin') && !current?.company.setup_completed_at && <NavLink to="/setup">Company setup</NavLink>}
        {hasRole('admin', 'manager', 'reviewer') && <NavLink to="/procedures">Procedures</NavLink>}
        {hasRole('admin', 'manager', 'reviewer') && <NavLink to="/library">Technique library</NavLink>}
        {hasRole('admin', 'manager', 'reviewer') && <NavLink to="/limits">Test limits</NavLink>}
        {hasRole('admin', 'manager', 'reviewer') && <NavLink to="/audit">Audit trail</NavLink>}
        {hasRole('admin') && <NavLink to="/company">Company</NavLink>}
        {hasRole('admin') && <NavLink to="/import">Import from spreadsheets</NavLink>}
        {hasRole('admin') && <NavLink to="/licence">Licence</NavLink>}
        {isVendor && <><div className="navhead">DS Technical</div><NavLink to="/vendor">Vendor console</NavLink></>}
      </nav>
      <main className="content">
        {needsSetup && <div className="banner">Finish setting up {current?.company.name}. <Link to="/setup">Start company setup →</Link></div>}
        {current?.company.is_demo && <div className="banner demo">Demo company: made-up data, reset regularly.</div>}
        <Outlet />
      </main>
    </div>
  );
}
