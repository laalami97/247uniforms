import { Navigate, Route, Routes, useParams } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { Spinner } from './components/ui.jsx';
import Shell from './components/Shell.jsx';
import Login from './pages/Login.jsx';
import ProjectLink from './pages/ProjectLink.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Deals from './pages/Deals.jsx';
import Companies from './pages/Companies.jsx';
import CompanyDetail from './pages/CompanyDetail.jsx';
import Quotes from './pages/Quotes.jsx';
import QuoteEditor from './pages/QuoteEditor.jsx';
import QuotePrint from './pages/QuotePrint.jsx';
import Projects from './pages/Projects.jsx';
import OrderDetail from './pages/OrderDetail.jsx';
import Production from './pages/Production.jsx';
import Team from './pages/Team.jsx';
import Account from './pages/Account.jsx';
import PortalHome from './pages/PortalHome.jsx';
import Catalog from './pages/Catalog.jsx';
import Settings from './pages/Settings.jsx';
import Unsubscribe from './pages/Unsubscribe.jsx';
import Meetings from './pages/Meetings.jsx';
import PortalMeetings from './pages/PortalMeetings.jsx';

// Old tracking links keep working: they open the project link page.
function TrackRedirect() {
  const { token } = useParams();
  return <Navigate to={`/p/${token}`} replace />;
}

export default function App() {
  const { user, ready } = useAuth();
  if (!ready) return <Spinner />;

  return (
    <Routes>
      {/* public customer link — works signed in or not */}
      <Route path="/p/:token" element={<ProjectLink />} />
      <Route path="/unsubscribe/:token" element={<Unsubscribe />} />
      <Route path="/track/:token" element={<TrackRedirect />} />
      {user && <Route path="/quotes/:id/print" element={<QuotePrint />} />}
      <Route path="*" element={<Private />} />
    </Routes>
  );
}

function Private() {
  const { user, isStaff, isOffice, canCrm, canSell, isAdmin } = useAuth();
  if (!user) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  if (!isStaff) {
    return (
      <Shell portal>
        <Routes>
          <Route path="/portal" element={<PortalHome />} />
          <Route path="/portal/projects/:id" element={<OrderDetail portal />} />
          <Route path="/portal/quotes/:id" element={<QuoteEditor portal />} />
          <Route path="/portal/meetings" element={<PortalMeetings />} />
          <Route path="/portal/account" element={<Account />} />
          <Route path="*" element={<Navigate to={user.must_change_password ? '/portal/account' : '/portal'} replace />} />
        </Routes>
      </Shell>
    );
  }

  const home = user.must_change_password ? '/account' : isOffice ? '/dashboard' : '/production';
  return (
    <Shell>
      <Routes>
        {isOffice && <Route path="/dashboard" element={<Dashboard />} />}
        {isOffice && <Route path="/companies" element={<Companies />} />}
        {isOffice && <Route path="/companies/:id" element={<CompanyDetail />} />}
        {canCrm && <Route path="/deals" element={<Deals />} />}
        {canSell && <Route path="/quotes" element={<Quotes />} />}
        {canSell && <Route path="/quotes/:id" element={<QuoteEditor />} />}
        <Route path="/projects" element={<Projects />} />
        <Route path="/projects/:id" element={<OrderDetail />} />
        <Route path="/production" element={<Production />} />
        <Route path="/meetings" element={<Meetings />} />
        <Route path="/catalog" element={<Catalog />} />
        {isAdmin && <Route path="/settings" element={<Settings />} />}
        <Route path="/team" element={<Team />} />
        <Route path="/account" element={<Account />} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
    </Shell>
  );
}
