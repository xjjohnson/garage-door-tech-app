import { ErrorBoundaryProps, Stack } from 'expo-router';
import * as Updates from 'expo-updates';
import { useEffect } from 'react';
import { Pressable, View } from 'react-native';
import { Text } from '../components/AppText';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { RoleThemeSync } from '../components/RoleThemeSync';
import { OdooCustomerBackgroundSync } from '../components/OdooCustomerBackgroundSync';
import { OdooInvoicesSync } from '../components/OdooSales';
import { OdooJobSync } from '../components/OdooJobSync';
import { OdooNotesSync } from '../components/OdooNotesSync';
import { OdooPhotoSync } from '../components/OdooPhotoSync';
import { OdooFollowUpSync } from '../components/OdooFollowUpSync';
import { DeptBadgeSync } from '../components/DeptBadgeSync';
import { OdooSettingsSync } from '../components/OdooSettingsSync';
import { OdooPartsUsedSync } from '../components/OdooPartsUsedSync';
import { OdooRefreshSync } from '../components/OdooRefreshSync';
import { OdooVisitSync } from '../components/OdooVisitSync';
import { OdooChecklistSync } from '../components/OdooChecklistSync';
import { OdooReportSync } from '../components/OdooReportSync';
import { OdooEquipmentSync } from '../components/OdooEquipmentSync';
import { OdooAttendanceSync } from '../components/OdooAttendanceSync';
import { PushSync } from '../components/PushSync';
import { LockGate } from '../components/LockGate';
import { KeyBanner } from '../components/KeyBanner';
import { SaveBanner } from '../components/SaveBanner';
import { DatabaseBanner } from '../components/DatabaseBanner';
import { TestModeBanner } from '../components/TestModeBanner';
import { OdooLocationSync } from '../components/OdooLocationSync';
import { AttachmentsProvider } from '../lib/useAttachments';
import { CalculatorLinkProvider } from '../lib/useCalculatorLink';
import { CustomersProvider } from '../lib/useCustomers';
import { FollowUpsProvider } from '../lib/useFollowUps';
import { InvoicesProvider } from '../lib/useInvoices';
import { JobsProvider } from '../lib/useJobs';
import { OdooProvider } from '../lib/useOdoo';
import { PriceSheetProvider } from '../lib/usePriceSheet';
import { ScheduleProvider } from '../lib/useSchedule';
import { StockProvider } from '../lib/useStock';
import { StockLock } from '../lib/useStockLock';
import { WorkLogProvider } from '../lib/useWorkLog';
import { BUILD_INFO } from '../lib/appVersion';
import { installCrashHandler } from '../lib/crash';
import { loadFonts } from '../lib/fonts';
import { describeError, log } from '../lib/log';
import { useColorSchemeReload } from '../lib/useColorSchemeReload';
import { colors, isDark, touch, type, bw, rad, sp, fs } from '../theme';
import { makeStyles } from '../lib/makeStyles';
import { useThemeVersion } from '../lib/useThemeVersion';

// Errors nobody caught go to the log before anything else runs.
installCrashHandler(log);

/**
 * The whole app: saved data for every screen (jobs, customers, prices, invoices, schedule, time and miles, truck stock, photos and signatures, Odoo team), then a stack with the four
 * sections (as tabs) at the bottom and full pages such as a quote on top.
 * Routes live in this folder; see app/README.md, "Screens and routes".
 */
export default function RootLayout() {
  useThemeVersion();
  useEffect(() => {
    log.prune();
    loadFonts();
    log.info('app', `started · ${BUILD_INFO}`);
  }, []);
  useColorSchemeReload();
  return (
    <SafeAreaProvider>
      <JobsProvider>
        <CustomersProvider>
          <PriceSheetProvider>
            <InvoicesProvider>
              <FollowUpsProvider>
                <ScheduleProvider>
                  <WorkLogProvider>
                    <StockProvider>
                      <AttachmentsProvider>
                        <OdooProvider>
                          <StockLock />
                          <CalculatorLinkProvider>
                            <StatusBar style={isDark ? 'light' : 'dark'} />
                            <RoleThemeSync />
                            <OdooCustomerBackgroundSync />
                            <OdooJobSync />
                            <OdooVisitSync />
                            <OdooRefreshSync />
                            <OdooPartsUsedSync />
                            <OdooPhotoSync />
                            <OdooNotesSync />
                            <OdooFollowUpSync />
                            <DeptBadgeSync />
                            <OdooSettingsSync />
                            <OdooReportSync />
                            <OdooChecklistSync />
                            <OdooAttendanceSync />
                            <OdooLocationSync />
                            <OdooEquipmentSync />
                            <OdooInvoicesSync />
                            <PushSync />
                            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
                              <Stack.Screen name="(tabs)" />
                              <Stack.Screen name="roles" options={{ gestureEnabled: false }} />
                              <Stack.Screen name="price-book" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="ticket/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="ticket-show/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="ticket-add" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="job-address/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="quote/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="backup" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="customer/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="invoices" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="invoice/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="business" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="inspection/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="stats" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="follow-ups" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="schedule" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="time-log" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="stock" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="scorecard" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="dispatch" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="office" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="sales-area" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="overview" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="warehouse" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="purchasing" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="photos/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="team" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="door-weight" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="electrical" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="developer" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="product/[id]" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="accounts" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="sign-in-again" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="setup" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="new-job" options={{ presentation: 'modal' }} />
                              <Stack.Screen name="job/[id]" />
                            </Stack>
                            <DatabaseBanner />
                            <KeyBanner />
                            <SaveBanner />
                            <LockGate />
                            <TestModeBanner />
                          </CalculatorLinkProvider>
                        </OdooProvider>
                      </AttachmentsProvider>
                    </StockProvider>
                  </WorkLogProvider>
                </ScheduleProvider>
              </FollowUpsProvider>
            </InvoicesProvider>
          </PriceSheetProvider>
        </CustomersProvider>
      </JobsProvider>
    </SafeAreaProvider>
  );
}

/**
 * Shown instead of a screen that hit an error while drawing, rather than a
 * blank page. The error is in the log (Settings, tap the version 7 times).
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const styles = useStyles();
  useEffect(() => {
    log.error('crash', `Screen error: ${describeError(error, 12)}`);
  }, [error]);
  return (
    <View style={styles.fail} testID="error-screen">
      <Text style={styles.failTitle} accessibilityRole="header">
        Something went wrong
      </Text>
      <Text style={styles.failBody}>The app hit an error on this screen. It's saved in the log, so it can be fixed. Your saved jobs and invoices are safe.</Text>
      <Pressable onPress={retry} accessibilityRole="button" style={({ pressed }) => [styles.failButton, pressed && styles.failPressed]}>
        <Text style={styles.failButtonText}>Try again</Text>
      </Pressable>
      <Pressable onPress={() => Updates.reloadAsync().catch(() => undefined)} accessibilityRole="button" style={({ pressed }) => [styles.failButton, styles.failSecondary, pressed && styles.failPressed]}>
        <Text style={[styles.failButtonText, styles.failSecondaryText]}>Restart the app</Text>
      </Pressable>
    </View>
  );
}

const useStyles = makeStyles(() => ({
  fail: { flex: 1, backgroundColor: colors.bg, padding: sp(24), justifyContent: 'center', gap: sp(16) },
  failTitle: { fontSize: type.big, fontWeight: '800', color: colors.text },
  failBody: { fontSize: type.body, fontWeight: '600', color: colors.muted, lineHeight: fs(26) },
  failButton: { minHeight: touch.min, borderRadius: rad(12), backgroundColor: colors.selected, alignItems: 'center', justifyContent: 'center' },
  failSecondary: { backgroundColor: colors.card, borderWidth: bw(1.5), borderColor: colors.border },
  failPressed: { backgroundColor: colors.info },
  failButtonText: { fontSize: type.body, fontWeight: '800', color: colors.onSelected },
  failSecondaryText: { color: colors.text },
}));
