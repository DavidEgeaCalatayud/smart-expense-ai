import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { Fragment, Suspense } from 'react';
import { LogBox, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AuthProvider, useAuth } from '../src/auth/AuthProvider';
import { BottomNavigation } from '../src/components/WorkspaceNav';
import { DATABASE_NAME } from '../src/database/constants';
import { initializeDatabase } from '../src/database/initializeDatabase';
import { NotificationObserver } from '../src/notifications/NotificationObserver';
import { AppPreferencesProvider, useAppPreferences } from '../src/preferences/AppPreferences';
import { AppLockProvider } from '../src/security/AppLockProvider';
import { OnlineSyncProvider } from '../src/sync/OnlineSyncProvider';
import { ActivityIndicator, View } from '../src/ui/primitives';
import { PaymentDetectionObserver } from '../src/features/paymentDetection/PaymentDetectionObserver';
import { SnackbarProvider } from '../src/ui/Snackbar';
import { personalSetupEnabled } from '../src/api/personalServer';
import { PersonalServerGate } from '../src/features/auth/PersonalServerGate';

const ServerGate = personalSetupEnabled ? PersonalServerGate : Fragment;

// Debug-only LogBox banners can cover persistent navigation targets on the
// headless Android emulator. Keep warnings in the runner logs, but suppress the
// visual overlay only for the explicit E2E build used by Maestro.
if (process.env.EXPO_PUBLIC_E2E_MODE === '1') {
  LogBox.ignoreAllLogs();
}

function AppFallback() {
  return (
    <View style={styles.loading}>
      <ActivityIndicator size="large" />
    </View>
  );
}

function AuthenticatedStack() {
  const { user, isLoading } = useAuth();
  const { dark } = useAppPreferences();

  if (isLoading) {
    return <AppFallback />;
  }

  return (
    <OnlineSyncProvider key={user?.id ?? 'signed-out'}>
      <NotificationObserver />
      <PaymentDetectionObserver />
      <AppLockProvider>
      <StatusBar style={dark ? 'light' : 'dark'} />
      <View style={{ flex: 1 }}>
      <Stack
        screenOptions={{
          headerShown: false,
          // RN 0.86/Fabric has an open Android mounting crash associated with native-stack
          // transitions. This app does not depend on Android route animations, so keep the native
          // stack while disabling only that transition path; iOS retains its platform animation.
          animation: Platform.OS === 'android' ? 'none' : 'default',
        }}
      >
        <Stack.Protected guard={user !== null}>
          <Stack.Screen name="index" />
          <Stack.Screen name="transactions" />
          <Stack.Screen name="insights" />
          <Stack.Screen name="more" />
          <Stack.Screen name="money" />
          <Stack.Screen name="payment-detection" />
          <Stack.Screen name="imports" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="categories" />
          <Stack.Screen name="budgets" />
          <Stack.Screen name="dashboard" />
          <Stack.Screen name="intelligence" />
          <Stack.Screen name="historical" />
          <Stack.Screen name="predictions" />
          <Stack.Screen name="suggestions" />
          <Stack.Screen name="assistant" />
          <Stack.Screen name="reports" />
          <Stack.Screen name="advanced-insights" />
          <Stack.Screen name="account" />
        </Stack.Protected>
        <Stack.Protected guard={user === null}>
          <Stack.Screen name="sign-in" />
          <Stack.Screen name="register" />
          <Stack.Screen name="forgot-password" />
          <Stack.Screen name="reset-password" />
        </Stack.Protected>
      </Stack>
      {user ? <BottomNavigation /> : null}
      </View>
      </AppLockProvider>
    </OnlineSyncProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppPreferencesProvider>
      <SnackbarProvider>
      <ServerGate>
      <Suspense fallback={<AppFallback />}>
        <SQLiteProvider
          databaseName={DATABASE_NAME}
          onInit={initializeDatabase}
          useSuspense
        >
          <AuthProvider>
            <AuthenticatedStack />
          </AuthProvider>
        </SQLiteProvider>
      </Suspense>
      </ServerGate>
      </SnackbarProvider>
      </AppPreferencesProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  loading: {
    alignItems: 'center',
    backgroundColor: '#f6f7f9',
    flex: 1,
    justifyContent: 'center',
  },
});
