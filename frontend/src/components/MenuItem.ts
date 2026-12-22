// src/components/MenuItem.ts
import { AccountTree as AccountTreeIcon, Assignment as AssignmentIcon, Home as HomeIcon, Schema as SchemaIcon, Settings as SettingsIcon, MenuBook as MenuBookIcon } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { useSelector } from 'react-redux';
import { hasMenuPermission } from '../utils/menuPermission';
import SignIn from '../SignIn';
import Home from './home/HomePage';
import Home2 from './home2/HomePage';
import DutyTicket from './Ticket/DutyTicket';


export interface IMenuItem {
  text: string;
  path: string;
  icon?: React.ComponentType;
  component?: React.ComponentType;
  isSingleLayout?: boolean; // 是否使用单独的布局，即不显示菜单和顶栏
  isVisibleInMenu?: boolean;// 是否显示在菜单中
  requireAuth?: boolean; // 是否需要登录
  children?: IMenuItem[];
}

const useMenuItems = (): IMenuItem[] => {
  const { t } = useTranslation();
  const user = useSelector((state: any) => state.auth.user);
  const allowed = (key: string) => hasMenuPermission(user, key);

  return [
    // { text: t('menu.workbench'), path: '', component: Home, isVisibleInMenu: true, icon: HomeIcon },
    { text: t('menu.workbench'), path: '/', component: Home, isVisibleInMenu: true, icon: HomeIcon },
    {
      text: t('menu.ticketManagement'),
      path: '/ticket',
      icon: AssignmentIcon,
      isVisibleInMenu: true,
      children: [
        { text: t('menu.ticketDuty'), path: '/ticket/duty', component: DutyTicket },
        { text: t('menu.ticketOwner'), path: '/ticket/owner', component: Home2 },
        { text: t('menu.ticketRelation'), path: '/ticket/relation', component: Home },
        { isVisibleInMenu: allowed('ticket_view'), text: t('menu.ticketView'), path: '/ticket/view', component: Home },
        { isVisibleInMenu: allowed('ticket_intervene'), text: t('menu.ticketIntervene'), path: '/ticket/intervene', component: Home },
        { isVisibleInMenu: allowed('ticket_export'), text: '工单报表', path: '/ticket/reports', component: Home },
        { isVisibleInMenu: allowed('ticket_all'), text: t('menu.ticketAll'), path: '/ticket/all', component: Home },
      ],
    },
    {
      text: t('menu.workflowManagement'),
      path: '/workflow',
      icon: SchemaIcon,
      isVisibleInMenu: allowed('workflow_manage'),
      component: Home
    },
    {
      text: '服务目录',
      path: '/service',
      icon: MenuBookIcon,
      isVisibleInMenu: ['setting_sla', 'setting_statistics', 'ticket_statistics', 'sla_analysis'].some(allowed),
      children: [
        { isVisibleInMenu: allowed('sla_analysis'), text: '改进指南', path: '/service/guide', component: Home },
        { isVisibleInMenu: allowed('setting_sla'), text: '服务标准', path: '/service/catalog', component: Home },
        { isVisibleInMenu: allowed('sla_analysis'), text: '服务分析', path: '/service/analysis', component: Home },
        { isVisibleInMenu: allowed('sla_improvement') && allowed('sla_analysis'), text: '持续改进', path: '/service/improvements', component: Home },
        { isVisibleInMenu: allowed('setting_statistics'), text: '统计任务', path: '/service/timing', component: Home },
        { isVisibleInMenu: allowed('ticket_statistics'), text: '计时日报', path: '/service/statistics', component: Home },
      ],
    },
    {
      text: t('menu.organization'),
      path: '/organization',
      icon: AccountTreeIcon,
      isVisibleInMenu: allowed('user_manage') || allowed('role_manage'),
      children: [
        { isVisibleInMenu: allowed('user_manage'), text: t('menu.userAndDept'), path: '/organization/userdept', component: Home },
        { isVisibleInMenu: allowed('role_manage'), text: t('menu.role'), path: '/organization/role', component: Home },
      ],
    },
    {
      text: t('menu.setting'),
      path: '/setting',
      icon: SettingsIcon,
      isVisibleInMenu: ['setting_tenant', 'setting_application', 'setting_notification', 'setting_mail', 'setting_authentication', 'setting_components'].some(allowed),
      children: [
        { isVisibleInMenu: allowed('setting_tenant'), text: t('menu.tenant'), path: '/setting/tenant', component: Home },
        { isVisibleInMenu: allowed('setting_application'), text: t('menu.application'), path: '/setting/application', component: Home },
        { isVisibleInMenu: allowed('setting_notification'), text: t('menu.notification'), path: '/setting/notification', component: Home },
        { isVisibleInMenu: allowed('setting_mail'), text: t('menu.mail'), path: '/setting/mail', component: Home },
        { isVisibleInMenu: allowed('setting_components'), text: '组件参数', path: '/setting/components', component: Home },
        { isVisibleInMenu: allowed('setting_authentication'), text: t('menu.authentication'), path: '/setting/authentication', component: Home },
      ]
    },
    { text: t('menu.signin'), path: 'signin', component: SignIn, isSingleLayout: true, isVisibleInMenu: false },
  ].map(item => ({ ...item, children: item.children?.filter(child => (child as IMenuItem).isVisibleInMenu !== false) }));
};

export default useMenuItems;
