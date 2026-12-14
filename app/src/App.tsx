import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SessionProvider, useSession } from './lib/session';
import Layout from './components/Layout';
import SignIn from './pages/SignIn';
import People from './pages/People';
import Licence from './pages/Licence';
import { ModuleGate, Placeholder } from './pages/Placeholder';

function Routed() {
  const { session, loading, current } = useSession();
  if (loading) return <div className="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  if (!current) return <div className="center"><p>Your account isn't linked to a company yet. Ask your administrator for an invite.</p></div>;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Placeholder title="Dashboard" note="Jobs in progress, reports awaiting review, and anything expiring in the next 60 days." />} />
        <Route path="jobs" element={<Placeholder title="Jobs" />} />
        <Route path="people" element={<People />} />
        <Route path="clients" element={<Placeholder title="Clients & sites" />} />
        <Route path="reports" element={<Placeholder title="Reports" />} />
        <Route path="raw-data" element={<ModuleGate module="raw_data" title="Raw data"><Placeholder title="Raw data" /></ModuleGate>} />
        <Route path="timesheets" element={<ModuleGate module="timesheets" title="Timesheets"><Placeholder title="Timesheets" /></ModuleGate>} />
        <Route path="commercial" element={<ModuleGate module="commercial" title="Quotes & invoices"><Placeholder title="Quotes & invoices" /></ModuleGate>} />
        <Route path="equipment" element={<ModuleGate module="equipment" title="Equipment"><Placeholder title="Equipment" /></ModuleGate>} />
        <Route path="setup" element={<Placeholder title="Company setup" note="First-time setup wizard: company, technicians, clients, equipment, rates, numbering." />} />
        <Route path="licence" element={<Licence />} />
        <Route path="audit" element={<Placeholder title="Audit trail" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <SessionProvider><Routed /></SessionProvider>
    </BrowserRouter>
  );
}
