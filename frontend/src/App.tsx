import TicketReports from './components/TicketReports';
import ServiceAnalysis from './components/ServiceAnalysis';
import ImprovementGuide from './components/ImprovementGuide';
import MailSettingsPage from './components/Setting/Mail';
import ComponentSettings from './components/Setting/ComponentSettings';
import TimingSettings from './components/Setting/TimingSettings';
import SLAServiceCatalog from './components/Setting/SLAServiceCatalog';
import TimingReport from './components/Ticket/TimingReport';
import TicketCategories from './components/Workflow/TicketCategories';
import { ReactNode, useEffect } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { getMyMenuPermissions } from './services/menuPermission';
import { beginMenuPermissionLoad, setMenuPermissions } from './store/authSlice';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import SnackbarProvider from './components/commonComponents/Snackbar/SnackbarProvider';
import { getTenantByDomain } from './services/tenant';
import { setTenantBasicInfo } from './store';
import PrivateRoute from './utils/PrivateRoute';

import MicrosoftOidcCallback from './components/Auth/MicrosoftOidcCallback';
import WecomCallback from './components/Auth/WecomCallback';
import Layout from './components/layout';
import Role from './components/Organization/Role';
import UserDept from './components/Organization/UserDept';
import { ApplicationList } from './components/Setting/Application';
import AuthenticationList from './components/Setting/Authentication';
import { NotificationList } from './components/Setting/Notification';
import Tenant from './components/Setting/Tenant';
import AllTicket from './components/Ticket/AllTicket';
import DutyTicket from './components/Ticket/DutyTicket';
import InterveneTicket from './components/Ticket/InterveneTicket';
import NewTicketPage from './components/Ticket/NewTicketPage';
import OwerTicket from './components/Ticket/OwnerTicket';
import RelationTicket from './components/Ticket/RelationTicket';
import TicketDetailPage from './components/Ticket/TicketDetailPage';
import ViewTicket from './components/Ticket/ViewTicket';
import Workbench from './components/Workbench';
import WorkflowDetail from './components/Workflow/WorkflowDetail';
import { WorkflowList } from './components/Workflow/WorkflowList';
import SignIn from './SignIn';


const App = () => {
  const dispatch = useDispatch();
  const email = useSelector((state: any) => state.auth.user?.email);
  const authenticated = useSelector((state: any) => state.auth.isAuthenticated);
  useEffect(() => {
    if (!authenticated || !email) return;
    const controller = new AbortController();
    dispatch(beginMenuPermissionLoad());
    const refresh = async () => {
      try {
        const result = await getMyMenuPermissions(controller.signal);
        if (!controller.signal.aborted) dispatch(setMenuPermissions({ email, permissions: result.code === 0 ? result.data.permissions : [], failed: result.code !== 0, userType: result.code === 0 ? result.data.userType : undefined }));
      } catch { if (!controller.signal.aborted) dispatch(setMenuPermissions({ email, permissions: [], failed: true })); }
    };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    window.addEventListener('menu-permissions-changed', refresh);
    return () => { controller.abort(); window.clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('menu-permissions-changed', refresh); };
  }, [authenticated, email, dispatch]);

  useEffect(() => {
    const fetchTenantInfo = async () => {
      try {
        const domain = window.location.hostname;
        const response = await getTenantByDomain(domain);
        if (response.code === 0) {
          dispatch(setTenantBasicInfo(response.data.tenantInfo));
        }
      } catch (error) {
        console.error('get tenant info fail:', error);
      }
    };
    fetchTenantInfo();

    // set interval to refresh tenant info, every 30 minutes
    const intervalId = setInterval(fetchTenantInfo, 30 * 60 * 1000);

    // clear interval when component unmount
    return () => clearInterval(intervalId);
  }, [dispatch]);

  const routes: ReactNode[] = [
    <Route
      key={'signin'}
      path={'signIn'}
      element={< SignIn />}
    />,
    <Route
      key={'oauth-wecom-callback'}
      path={'/oauth/wecom/callback'}
      element={<WecomCallback />}
    />,
    <Route
      key={'oauth-microsoft-callback'}
      path={'/oauth/microsoft/callback'}
      element={<MicrosoftOidcCallback />}
    />,
    <Route
      key={'root'}
      path={'/'}
      element={<PrivateRoute element={<Layout children={<Workbench />} />} />}

    />,
    <Route
      key={'home'}
      path={'home'}
      element={<PrivateRoute element={<Layout children={<Workbench />} />} />}

    />,
    <Route
      key={'ticketManagement'}
      path={'/ticket'}
    >
      <Route key={'ticketNew'}
        path={'/ticket/new'}
        element={<PrivateRoute element={<Layout children={<NewTicketPage />} />} />}
      />
      <Route key={'ticketDuty'}
        path={'/ticket/duty'}
        element={<PrivateRoute element={<Layout children={<DutyTicket />} />} />}
      />
      <Route key={'ticketOwner'}
        path={'/ticket/owner'}
        element={<PrivateRoute element={<Layout children={<OwerTicket />} />} />}
      />
      <Route key={'ticketRelation'}
        path={'/ticket/relation'}
        element={<PrivateRoute element={<Layout children={<RelationTicket />} />} />}
      />
      <Route key={'ticketView'}
        path={'/ticket/view'}
        element={<PrivateRoute element={<Layout children={<ViewTicket />} />} />}
      />
      <Route key={'ticketIntervene'}
        path={'/ticket/intervene'}
        element={<PrivateRoute element={<Layout children={<InterveneTicket />} />} />}
      />
      <Route key={'ticketAll'}
        path={'/ticket/all'}
        element={<PrivateRoute element={<Layout children={<AllTicket />} />} />}
      />
      <Route key={'ticketReports'} path={'/ticket/reports'} element={<PrivateRoute element={<Layout children={<TicketReports />} />} />} />
      <Route key={'legacyTimingReport'} path={'/ticket/statistics'} element={<Navigate to="/service/statistics" replace />} />
      <Route key={'ticketDetail'}
        path={'/ticket/:ticketId'}
        element={<PrivateRoute element={<Layout children={<TicketDetailPage />} />} />}
      />
    </Route>,
    <Route
      key={'ticketCategories'} path={'/workflow/categories'} element={<PrivateRoute element={<Layout children={<TicketCategories />} />} />}
    />,
    <Route
      key={'workflow'}
      path={'/workflow'}
      element={<PrivateRoute element={<Layout children={<WorkflowList />} />} />}
    />,
    <Route
      key={'workflowDetail'}
      path={'/workflow/:workflowId'}
      element={<PrivateRoute element={<Layout children={<WorkflowDetail />} />} />}
    />,
    <Route key={'serviceDirectory'} path={'/service'}>
      <Route key={'serviceCatalog'} path={'/service/catalog'} element={<PrivateRoute element={<Layout children={<SLAServiceCatalog />} />} />} />
      <Route key={'serviceGuide'} path={'/service/guide'} element={<PrivateRoute element={<Layout children={<ImprovementGuide />} />} />} />
      <Route key={'serviceAnalysis'} path={'/service/analysis'} element={<PrivateRoute element={<Layout children={<ServiceAnalysis />} />} />} />
      <Route key={'serviceImprovements'} path={'/service/improvements'} element={<PrivateRoute element={<Layout children={<ServiceAnalysis initialImprove />} />} />} />
      <Route key={'serviceTiming'} path={'/service/timing'} element={<PrivateRoute element={<Layout children={<TimingSettings />} />} />} />
      <Route key={'serviceStatistics'} path={'/service/statistics'} element={<PrivateRoute element={<Layout children={<TimingReport />} />} />} />
    </Route>,
    <Route
      key={'organization'}
      path={'/organization'}
    >
      <Route key={'userAndDept'}
        path={'/organization/userdept'}
        element={<PrivateRoute element={<Layout children={<UserDept />} />} />}
      />
      <Route key={'role'}
        path={'/organization/role'}
        element={<PrivateRoute element={<Layout children={<Role />} />} />}
      />
    </Route>,
    <Route
      key={'setting'}
      path={'/setting'}
    >
      <Route key={'tenant'}
        path={'/setting/tenant'}
        element={<PrivateRoute element={<Layout children={<Tenant />} />} />}
      />
      <Route key={'application'}
        path={'/setting/application'}
        element={<PrivateRoute element={<Layout children={<ApplicationList />} />} />}
      />
      <Route key={'notification'}
        path={'/setting/notification'}
        element={<PrivateRoute element={<Layout children={<NotificationList />} />} />}
      />
      <Route key={'mail'} path={'/setting/mail'} element={<PrivateRoute element={<Layout children={<MailSettingsPage />} />} />} />
        <Route key={'components'} path={'/setting/components'} element={<PrivateRoute element={<Layout children={<ComponentSettings />} />} />} />
        <Route key={'timing'} path={'/setting/timing'} element={<Navigate to="/service/timing" replace />} />
        <Route key={'slaCatalog'} path={'/setting/sla'} element={<Navigate to="/service/catalog" replace />} />
      <Route key={'authentication'}
        path={'/setting/authentication'}
        element={<PrivateRoute element={<Layout children={<AuthenticationList />} />} />}
      />
    </Route>
  ];

  return (
    <SnackbarProvider>
      <div className="App">
        <BrowserRouter>
          <Routes>
            {routes}
          </Routes>
        </BrowserRouter>
      </div>
    </SnackbarProvider>
  );
};

export default App;
