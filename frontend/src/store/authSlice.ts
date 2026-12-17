import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import camelcaseKeys from 'camelcase-keys';
import { jwtDecode } from 'jwt-decode';


interface AuthState {
  isAuthenticated: boolean;
  user: null | User
}

interface User {
  menuPermissions?: string[],
  permissionsLoaded?: boolean,
  permissionsError?: boolean,
  name: string,
  alias: string,
  email: string,
  type: string,
  tenantId: string,
}

const initialState: AuthState = {
  isAuthenticated: false,
  user: null
};

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    beginMenuPermissionLoad: (state) => { if (state.user) state.user.permissionsLoaded = false; },
    setMenuPermissions: (state, action: PayloadAction<{ email: string; permissions: string[]; failed?: boolean; userType?: string }>) => {
      if (state.user?.email === action.payload.email) {
        state.user.menuPermissions = action.payload.permissions;
        state.user.permissionsLoaded = true;
        state.user.permissionsError = !!action.payload.failed;
        if (action.payload.userType) state.user.type = action.payload.userType;
      }
    },
    loginState: (state, action: PayloadAction<string>) => {
      console.log('Before:', state);
      state.isAuthenticated = true;
      const decoded: any = jwtDecode(action.payload);
      state.user = camelcaseKeys(decoded.data, { deep: true }) as User;
      state.user.permissionsLoaded = false;
      console.log('state111111:', state);
      console.log('statestatestatestatestatestate');
      console.log('After:', state); // 打印状态
    },
    logoutState: (state) => {
      state.isAuthenticated = false;
      state.user = null;
    },
  },
});

export const { loginState, logoutState, beginMenuPermissionLoad, setMenuPermissions } = authSlice.actions;

export const authReducer = authSlice.reducer;
