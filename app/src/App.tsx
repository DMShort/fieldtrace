import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SessionProvider, useSession } from './lib/session';
import Layout from './components/Layout';
import SignIn from './pages/SignIn';
import Dashboard from './pages/Dashboard';
import People from './pages/People';
import Person from './pages/Person';
import Clients, { ClientDetail } from './pages/Clients';
import Jobs, { JobDetail } from './pages/Jobs';
import Audit from './pages/Audit';
import Setup from './pages/Setup';
import Licence from './pages/Licence';
import ImportPage from './import/ImportPage';
import GetApp from './pages/GetApp';
import { ModuleGate } from './pages/Placeholder';
import Reports from './reports/Reports';
import ReportPage from './reports/ReportPage';
import WorksheetEditor from './reports/WorksheetEditor';
import Library from './reports/Library';
import Procedures, { ProcedurePage } from './reports/Procedures';
import Company from './pages/Company';
import Schedule from './schedule/Schedule';
import RawData from './rawdata/RawData';
import Limits from './reports/Limits';
import Equipment, { EquipmentDetail } from './pages/Equipment';
import ClientReport, { ReportPreview } from './reports/ClientReport';
import Timesheets from './timesheets/Timesheets';
import SetPassword from './pages/SetPassword';
import Commercial from './commercial/Commercial';
import QuotePage from './commercial/QuotePage';
import InvoicePage from './commercial/InvoicePage';
import CommercialPrint from './commercial/Paper';
import Sales from './sales/Sales';
import SharedDocument from './sharing/SharedDocument';
import Vendor from './vendor/Vendor';

function Routed() {
  const { session, loading, current, hasRole, isVendor } = useSession();
  const loc = useLocation();
  // The public sales page works signed in or out.
  if (loc.pathname === '/welcome') return <Sales />;
  // A document sent to a client: no sign-in.
  if (loc.pathname.startsWith('/d/')) return <Routes><Route path="/d/:token" element={<SharedDocument />} /></Routes>;
  if (location.pathname === '/set-password' && !loading) return <SetPassword />;
  if (loading) return <div className="center muted">Loading…</div>;
  if (!session) return <SignIn />;
  if (!current && isVendor) return <Routes><Route path="*" element={<Vendor standalone />} /></Routes>;
  if (!current) return <div className="center"><p>Your account isn't linked to a company yet. Ask your administrator for an invite.</p></div>;
  const admin = hasRole('admin');
  const manager = hasRole('admin', 'manager', 'reviewer');

  return (
    <Routes>
      <Route path="reports/:id/issued/:issueId" element={<ClientReport />} />
      <Route path="reports/:id/preview" element={<ReportPreview />} />
      <Route path=":kind/:id/sent/:issueId" element={<CommercialPrint />} />
      <Route path=":kind/:id/print" element={<CommercialPrint />} />
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="jobs" element={<Jobs />} />
        <Route path="jobs/:id" element={<JobDetail />} />
        <Route path="people" element={<People />} />
        <Route path="people/:id" element={<Person />} />
        <Route path="clients" element={<Clients />} />
        <Route path="clients/:id" element={<ClientDetail />} />
        <Route path="reports" element={<Reports />} />
        <Route path="reports/:id" element={<ReportPage />} />
        <Route path="worksheets/:id" element={<WorksheetEditor />} />
        <Route path="raw-data" element={<ModuleGate module="raw_data" title="Raw data"><RawData /></ModuleGate>} />
        <Route path="timesheets" element={<ModuleGate module="timesheets" title="Timesheets"><Timesheets /></ModuleGate>} />
        <Route path="commercial" element={<ModuleGate module="commercial" title="Quotes & invoices"><Commercial /></ModuleGate>} />
        <Route path="quotes/:id" element={<ModuleGate module="commercial" title="Quotes & invoices"><QuotePage /></ModuleGate>} />
        <Route path="invoices/:id" element={<ModuleGate module="commercial" title="Quotes & invoices"><InvoicePage /></ModuleGate>} />
        <Route path="equipment" element={<ModuleGate module="equipment" title="Equipment"><Equipment /></ModuleGate>} />
        <Route path="equipment/:id" element={<ModuleGate module="equipment" title="Equipment"><EquipmentDetail /></ModuleGate>} />
        {admin && <Route path="setup" element={<Setup />} />}
        {manager && <Route path="audit" element={<Audit />} />}
        {manager && <Route path="library" element={<Library />} />}
        <Route path="procedures" element={<Procedures />} />
        <Route path="procedures/:id" element={<ProcedurePage />} />
        {manager && <Route path="limits" element={<Limits />} />}
        {admin && <Route path="licence" element={<Licence />} />}
        {admin && <Route path="company" element={<Company />} />}
        {admin && <Route path="import" element={<ImportPage />} />}
        <Route path="schedule" element={<Schedule />} />
        <Route path="get-app" element={<GetApp />} />
        {isVendor && <Route path="vendor" element={<Vendor />} />}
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
