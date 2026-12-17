import React from 'react';
import { Navigate, useLocation, Link } from 'react-router-dom';
import { Alert, Box, Button, CircularProgress } from '@mui/material';
import { hasMenuPermission, permissionForPath } from './menuPermission';
import { useSelector } from 'react-redux';
import { RootState } from '../store';

interface PrivateRouteProps {
  element: React.ReactElement | null;
}

const PrivateRoute: React.FC<PrivateRouteProps> = ({ element }) => {
  const isAuthenticated = useSelector((state: RootState) => state.auth.isAuthenticated);
  const user = useSelector((state: RootState) => state.auth.user);
  const required = permissionForPath(useLocation().pathname);
  if (isAuthenticated && required && user?.type !== 'admin') {
    if (!user?.permissionsLoaded) return <Box sx={{ p: 4 }}><CircularProgress aria-label="加载菜单权限" /></Box>;
    if (!hasMenuPermission(user, required)) return <Box sx={{ p: 4 }}><Alert severity="warning">{user?.permissionsError ? '菜单权限加载失败，请刷新页面重试' : '没有访问此页面的权限'}</Alert><Button component={Link} to="/">返回工作台</Button></Box>;
  }
  return isAuthenticated ? element : <Navigate to="/signin" />;
};

export default PrivateRoute;
