import { createTheme } from '@mui/material/styles';

const theme = createTheme({
  components: {
    MuiDialogContent: {
      styleOverrides: {
        root: {
          // MUI normally removes this padding after DialogTitle. Outlined
          // input labels extend above their controls and need room to float.
          '.MuiDialogTitle-root + &': { paddingTop: 16 },
        },
      },
    },
  },
});

export default theme;
