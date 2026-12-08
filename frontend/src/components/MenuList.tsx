import React, { useState, useEffect } from 'react';
import { List, ListItemButton, ListItemText, ListItemIcon, Collapse, Menu, MenuItem, Tooltip } from '@mui/material';
import { useNavigate, useLocation } from 'react-router-dom';
import useMenuItems, { IMenuItem } from './MenuItem';

const MenuList = ({ collapsed = false }: { collapsed?: boolean }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const menuItems = useMenuItems();
  const parentPath = menuItems.find(item => item.children?.some(child => child.path === location.pathname))?.path || null;
  const [openParent, setOpenParent] = useState<string | null>(parentPath);
  const [popup, setPopup] = useState<{ anchor: HTMLElement; item: IMenuItem } | null>(null);
  useEffect(() => { setOpenParent(parentPath); setPopup(null); }, [location.pathname, parentPath, collapsed]);
  const selected = (item: IMenuItem) => location.pathname === item.path ||
    (item.path !== '/' && location.pathname.startsWith(item.path + '/'));
  const click = (event: React.MouseEvent<HTMLElement>, item: IMenuItem) => {
    if (!item.children) { navigate(item.path); return; }
    if (collapsed) setPopup({ anchor: event.currentTarget, item });
    else setOpenParent(current => current === item.path ? null : item.path);
  };
  return <>
    <List>
      {menuItems.filter(item => item.isVisibleInMenu).map(item => <React.Fragment key={item.path}>
        <Tooltip title={collapsed ? item.text : ''} placement="right" arrow>
          <ListItemButton aria-label={item.text} onClick={event => click(event, item)} selected={selected(item)}
            aria-haspopup={item.children && collapsed ? 'menu' : undefined}
            aria-expanded={item.children ? (collapsed ? popup?.item.path === item.path : openParent === item.path) : undefined}
            sx={{ minHeight: 48, justifyContent: collapsed ? 'center' : 'flex-start', px: collapsed ? 1 : 2 }}>
            {item.icon && <ListItemIcon sx={{ minWidth: 24, mr: collapsed ? 0 : 1 }}><item.icon /></ListItemIcon>}
            {!collapsed && <ListItemText primary={item.text} />}
          </ListItemButton>
        </Tooltip>
        {item.children && !collapsed && <Collapse in={openParent === item.path} timeout="auto" unmountOnExit>
          <List component="div" disablePadding>{item.children.map(child =>
            <ListItemButton key={child.path} onClick={() => navigate(child.path)} selected={selected(child)} sx={{ pl: 4 }}>
              <ListItemText primary={child.text} />
            </ListItemButton>)}</List>
        </Collapse>}
      </React.Fragment>)}
    </List>
    <Menu anchorEl={popup?.anchor || null} open={!!popup} onClose={() => setPopup(null)}
      anchorOrigin={{ vertical: 'top', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'left' }}>
      {popup?.item.children?.map(child => <MenuItem key={child.path} selected={selected(child)}
        onClick={() => { setPopup(null); navigate(child.path); }}>{child.text}</MenuItem>)}
    </Menu>
  </>;
};
export default MenuList;
