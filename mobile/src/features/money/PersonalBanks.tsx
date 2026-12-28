import { useCallback, useEffect, useRef, useState } from 'react';

import { MobileApiHttpError } from '../../api/client';
import { personalSetupEnabled } from '../../api/personalServer';
import { Button } from '../../ui/Button';
import { Card } from '../../ui/Card';
import { Alert, AppState, Linking, Pressable, StyleSheet, Text, TextInput, View } from '../../ui/primitives';
import { uiTokens } from '../../ui/tokens';
import { money } from '../home/financialFormat';
import { createBankingDemo } from './bankingDemo';
import { personalBanking, type BankConnection, type BankingView } from './personalBanking';

export function PersonalBanks({ demo = false }: { demo?: boolean }) {
  const [api] = useState(() => demo ? createBankingDemo() : personalBanking);
  const [view, setView] = useState<BankingView | null>(null);
  const [banks, setBanks] = useState<string[] | null>(null);
  const [country, setCountry] = useState('ES');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const waiting = useRef(false);
  const mounted = useRef(false);
  const running = useRef(false);

  const run = useCallback(async (action: string, work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(action);
    setError('');
    try {
      await work();
    } catch (e) {
      if (e instanceof MobileApiHttpError && [401, 403].includes(e.status)) setView(null);
      if (e instanceof MobileApiHttpError && e.code === 'bank_expired') {
        setView(await api.status().catch(() => null));
      }
      setError(e instanceof MobileApiHttpError && e.code?.startsWith('bank_')
        ? e.message : 'No se pudo consultar la conexión. Comprueba tu acceso a internet.');
    } finally {
      running.current = false;
      setBusy('');
    }
  }, [api]);

  const reload = useCallback(() => run('status', async () => {
    const data = await api.status();
    if (mounted.current) setView(data);
  }), [api, run]);

  useEffect(() => {
    mounted.current = true;
    void reload();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && waiting.current) {
        waiting.current = false;
        void reload();
      }
    });
    return () => { mounted.current = false; subscription.remove(); };
  }, [reload]);

  if (!view || view.mode === 'disabled') {
    if (!personalSetupEnabled || (!view && !error)) return null;
    return (
      <Card style={styles.card}>
        <Text style={styles.title}>Mis bancos</Text>
        <Text style={styles.muted}>{view?.mode === 'disabled'
          ? 'Enable Banking está desactivado para esta cuenta. Actívalo en tu servidor privado para consultar saldos.'
          : 'La conexión bancaria no está disponible. Comprueba la red y la versión de tu servidor.'}</Text>
        <Button label="Recargar bancos" variant="secondary" loading={!!busy} onPress={() => void reload()} />
      </Card>
    );
  }
  const blocked = !!busy;
  const results = banks?.filter((name) => name.toLowerCase().includes(query.toLowerCase().trim())) ?? [];
  const loadBanks = (code: string) => run('banks', async () => {
    const list = await api.banks(code);
    setBanks(list);
    setCountry(code);
    setQuery('');
  });
  const authorize = (name: string) => Alert.alert(
    name,
    demo ? 'Se añadirá una cuenta ficticia a la demo. No se realizará ninguna conexión bancaria.'
      : 'Se abrirá Enable Banking en tu navegador. Autoriza la consulta de saldos y vuelve a Mi dinero.',
    [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Continuar', onPress: () => void run('authorize', async () => {
        const url = await api.authorize(country, name);
        if (!mounted.current) return;
        if (typeof url === 'string') {
          waiting.current = true;
          await Linking.openURL(url);
        } else {
          setView(await api.status());
        }
        setBanks(null);
      }) },
    ],
  );
  const disconnect = (row: BankConnection) => Alert.alert(
    `Desconectar ${row.bank}`,
    demo ? 'Se quitará esta cuenta de la demo.'
      : 'Se cerrará la sesión bancaria y se borrarán los saldos consultados. Tus cuentas manuales se conservarán.',
    [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Desconectar', style: 'destructive', onPress: () => void run(row.id, async () => {
        await api.disconnect(row.id);
        setView({ ...view, connections: view.connections.filter((item) => item.id !== row.id) });
      }) },
    ],
  );

  return (
    <Card style={styles.card}>
      <Text style={styles.eyebrow}>ENABLE BANKING · {demo ? 'DEMO LOCAL' : view.mode === 'sandbox' ? 'PRUEBAS' : 'SOLO LECTURA'}</Text>
      <Text style={styles.title} accessibilityRole="header">Mis bancos</Text>
      <Text style={styles.muted}>{demo
        ? 'Prueba a consultar un saldo o a añadir otro banco. Los datos son ficticios y se borran al salir de la demo.'
        : 'Consulta tus saldos en euros. Se muestran aparte del patrimonio manual para evitar duplicados.'}</Text>
      {!demo && view.mode === 'sandbox' && <Text style={styles.warning}>Entorno de pruebas. Usa solo datos ficticios.</Text>}
      {view.connections.map((row) => (
        <View key={row.id} style={styles.bank}>
          <Text style={styles.heading}>{row.bank} · {row.country}</Text>
          <Text style={row.expired ? styles.warning : styles.muted}>{row.expired
            ? 'Autorización caducada. Desconecta el banco y vuelve a vincularlo.'
            : `Acceso hasta el ${new Date(row.validUntil).toLocaleDateString('es-ES')}`}</Text>
          {row.accounts.map(({ id, lastFour, balance }, index) => (
            <View key={id} style={styles.account}>
              <Text style={styles.heading}>Cuenta {lastFour ? `•••• ${lastFour}` : index + 1}</Text>
              {balance && (
                <>
                  <Text style={styles.amount}>{money(balance.amount)}</Text>
                  <Text style={styles.muted}>
                    {balance.kind.endsWith('AV') ? 'Disponible' : 'Contable'} · Consulta del {new Date(balance.fetchedAt).toLocaleString('es-ES')}
                  </Text>
                </>
              )}
              {!row.expired && <Button
                variant="secondary" label={balance ? 'Actualizar saldo' : 'Consultar saldo'}
                disabled={blocked} loading={busy === id}
                onPress={() => void run(id, async () => {
                  const refreshed = await api.refresh(row.id, id);
                  setView({ ...view, connections: view.connections.map((item) => item.id === row.id ? refreshed : item) });
                })}
              />}
            </View>
          ))}
          <Pressable accessibilityRole="button" disabled={blocked} style={styles.action} onPress={() => disconnect(row)}>
            <Text style={styles.warning}>{busy === row.id ? 'Desconectando…' : 'Desconectar banco'}</Text>
          </Pressable>
        </View>
      ))}
      {error ? <Text accessibilityRole="alert" style={styles.warning}>{error}</Text> : null}
      <View style={styles.row}>
        <Button label={banks ? 'Cerrar lista' : 'Conectar banco'} loading={busy === 'banks' || busy === 'authorize'}
          disabled={blocked} onPress={() => banks ? setBanks(null) : void loadBanks(country)} />
        <Button label="Recargar bancos" variant="secondary" disabled={blocked} loading={busy === 'status'} onPress={() => void reload()} />
      </View>
      {banks && (
        <>
          <Text style={styles.muted}>País de la entidad</Text>
          <View style={styles.row}>
            {['ES', 'DE', 'FR', 'IT', 'PT', 'FI'].map((code) => (
              <Pressable key={code} disabled={blocked} accessibilityRole="button"
                accessibilityState={{ selected: code === country }} onPress={() => void loadBanks(code)}
                style={[styles.country, country === code && styles.selected]}>
                <Text style={styles.heading}>{code}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput accessibilityLabel="Buscar banco" placeholder="Buscar banco" autoCorrect={false}
            style={styles.input} value={query} onChangeText={setQuery} />
          {results.slice(0, 10).map((name) => (
            <Pressable key={name} accessibilityRole="button" disabled={blocked} style={styles.action}
              onPress={() => authorize(name)}><Text style={styles.bankName}>{name}</Text></Pressable>
          ))}
          {results.length > 10 && <Text style={styles.muted}>Escribe el nombre para filtrar los {results.length} bancos.</Text>}
          {!results.length && <Text style={styles.muted}>No hay entidades que coincidan en este país.</Text>}
        </>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: 10, borderWidth: 1, borderColor: '#dce6e0', borderRadius: 20 },
  eyebrow: { fontSize: 11, letterSpacing: 1.1, color: uiTokens.color.brand, fontWeight: '800' },
  title: { fontSize: 20, fontWeight: '900' },
  muted: { color: uiTokens.color.muted, fontSize: 13, lineHeight: 19 },
  heading: { fontWeight: '800', fontSize: 15 },
  bank: { borderTopWidth: 1, borderColor: uiTokens.color.border, gap: 8, paddingTop: 16 },
  account: { padding: 14, gap: 8, backgroundColor: uiTokens.color.background, borderRadius: 14 },
  amount: { fontSize: 25, fontWeight: '900', fontVariant: ['tabular-nums'] },
  warning: { color: uiTokens.color.danger, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  country: { minHeight: 44, minWidth: 44, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  selected: { backgroundColor: uiTokens.color.brandSoft },
  input: { borderWidth: 1, borderColor: uiTokens.color.border, borderRadius: 12, padding: 12 },
  action: { minHeight: 44, justifyContent: 'center' },
  bankName: { color: uiTokens.color.brand, fontWeight: '700', fontSize: 16 },
});
