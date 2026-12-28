import { createContext, type PropsWithChildren, useContext, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, SafeAreaView, ScrollView, StyleSheet, Text, View } from '../../ui/primitives';
import { parsePersonalServer, previewServer, readPersonalServer, selectPersonalServer } from '../../api/personalServer';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import Icon from '../../ui/Icon';
import { Input } from '../../ui/Input';
import { uiTokens } from '../../ui/tokens';
import { PersonalBanks } from '../money/PersonalBanks';

const Context = createContext<{ origin: string; edit: () => void } | null>(null);

export function ServerIdentity({ disabled }: { disabled: boolean }) {
  const server = useContext(Context);
  if (!server) return null;
  const preview = server.origin === previewServer();
  return (
    <View style={styles.identity}>
      <Text style={styles.label}>{preview ? 'PRUEBAS · SOLO DATOS FICTICIOS' : 'SERVIDOR PERSONAL'}</Text>
      <Text selectable style={styles.copy}>{server.origin}</Text>
      <Button variant="secondary" label="Cambiar servidor" disabled={disabled} onPress={server.edit} />
    </View>
  );
}

function savedOrigin() {
  try { return readPersonalServer(); } catch { return null; }
}

export function PersonalServerGate({ children }: PropsWithChildren) {
  const [origin, setOrigin] = useState(savedOrigin);
  const [input, setInput] = useState(origin && origin !== previewServer() ? origin : '');
  const [page, setPage] = useState<'home' | 'private' | 'demo'>('home');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (origin) {
    return <Context.Provider value={{ origin, edit: () => {
      setError('');
      setPage('home');
      setOrigin(null);
    } }}>{children}</Context.Provider>;
  }

  const connect = async (target: string, preview: boolean) => {
    setBusy(true);
    setError('');
    try {
      setOrigin(await selectPersonalServer(target, preview));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo guardar el servidor.');
    } finally { setBusy(false); }
  };

  function confirm() {
    try {
      const target = parsePersonalServer(input);
      Alert.alert('Confirma tu servidor', target + '\n\nUsa solo una instalación que controles. Aquí iniciarás sesión en Smart Expense AI.', [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Continuar', onPress: () => void connect(target, false) },
      ]);
    } catch {
      setError('Escribe una dirección HTTPS válida sin rutas, parámetros ni credenciales.');
    }
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.safe}>
        <ScrollView key={page} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.container}>
          <View style={styles.content}>
            <View style={styles.brand}>
              <View style={styles.tile}><Icon name="wallet-outline" size={23} color={uiTokens.color.brand} /></View>
              <Text style={styles.label}>SMART EXPENSE AI  /  PERSONAL</Text>
            </View>
            {page === 'home' ? (
              <>
                <Text accessibilityRole="header" style={styles.title}>Mis cuentas</Text>
                <Card style={styles.card}>
                  <Text style={styles.heading}>Conectar mis bancos</Text>
                  <Text style={styles.copy}>Consulta tus saldos con Enable Banking desde tu instalación privada de Smart Expense AI.</Text>
                  <Button label="Usar mi servidor" disabled={busy} onPress={() => { setError(''); setPage('private'); }} />
                </Card>
                <Card style={styles.card}>
                  <Text style={styles.heading}>Explorar sin registro</Text>
                  <Text style={styles.copy}>Prueba la consulta de saldos con bancos ficticios. Funciona sin internet.</Text>
                  <Button variant="secondary" label="Probar Mis bancos" disabled={busy} onPress={() => { setError(''); setPage('demo'); }} />
                </Card>
                <View style={styles.identity}>
                  <Text style={styles.copy}>El servidor público permite probar el resto de la app. Usa solo datos ficticios.</Text>
                  <Button variant="secondary" label="Abrir servidor de pruebas" loading={busy} onPress={() => void connect(previewServer(), true)} />
                </View>
              </>
            ) : page === 'demo' ? (
              <>
                <Button label="Salir de la demo" variant="secondary" onPress={() => setPage('home')} />
                <PersonalBanks demo />
              </>
            ) : (
              <>
                <Text accessibilityRole="header" style={styles.title}>Servidor personal</Text>
                <Text style={styles.copy}>Introduce la dirección de tu API de Smart Expense AI con Enable Banking instalado. Deja fuera la ruta /api.</Text>
                <Input accessibilityLabel="Dirección HTTPS" autoCapitalize="none" autoCorrect={false} autoComplete="off"
                  placeholder="https://finanzas.ejemplo.es" keyboardType="url" maxLength={268}
                  editable={!busy} value={input} onChangeText={(text) => { setInput(text); setError(''); }} />
                <Button label="Comprobar y continuar" loading={busy} disabled={!input.trim()} onPress={confirm} />
                <Button label="Volver" variant="secondary" disabled={busy} onPress={() => { setPage('home'); setError(''); }} />
                <Text style={styles.copy}>La autorización del banco se hace en el navegador. Nunca pegues aquí contraseñas ni claves privadas.</Text>
              </>
            )}
            {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: uiTokens.color.background },
  container: { flexGrow: 1, justifyContent: 'center', paddingVertical: 28, paddingHorizontal: 20 },
  content: { alignSelf: 'center', width: '100%', maxWidth: 520, gap: 16 },
  brand: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  tile: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: uiTokens.color.brandSoft },
  label: { fontWeight: '800', letterSpacing: 1.1, fontSize: 11, color: uiTokens.color.brand, flexShrink: 1 },
  title: { fontSize: 32, fontWeight: '900', letterSpacing: -0.8, marginBottom: 4 },
  heading: { fontSize: 19, fontWeight: '800' },
  copy: { fontSize: 14, lineHeight: 21, color: uiTokens.color.muted },
  card: { gap: 12, padding: 20, borderRadius: 20, borderColor: '#dce6e0', borderWidth: 1 },
  identity: { gap: 8, marginBottom: 14 },
  error: { fontSize: 14, lineHeight: 20, color: uiTokens.color.danger },
});
