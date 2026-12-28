import { Landmark, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { apiFetch, ApiRequestError } from '../../services/apiClient';
import { formatMoneyInput } from '../../utils/money';

interface Connection {
  id: string;
  bank: string;
  country: string;
  validUntil: string;
  expired: boolean;
  accounts: {
    id: string;
    lastFour: string | null;
    balance: {
      amount: string;
      currency: 'EUR';
      kind: 'ITAV' | 'CLAV' | 'ITBD' | 'CLBD';
      fetchedAt: string;
    } | null;
  }[];
}

interface BankingView {
  mode: 'disabled' | 'sandbox' | 'production';
  connections: Connection[];
}

const countries = { ES: 'España', DE: 'Alemania', FR: 'Francia', IT: 'Italia', PT: 'Portugal', FI: 'Finlandia' };
const primary = 'rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50';
const secondary = 'rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-brand-700 disabled:opacity-50';
const field = 'mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-slate-900';

function status() {
  return apiFetch<BankingView>('/banking', {}, 'v2');
}

export function PersonalBanks() {
  const [view, setView] = useState<BankingView | null>(null);
  const [banks, setBanks] = useState<string[] | null>(null);
  const [country, setCountry] = useState('ES');
  const [selected, setSelected] = useState('');
  const [remove, setRemove] = useState<Connection | null>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [outcome] = useState(() => new URLSearchParams(location.search).get('banking'));

  useEffect(() => {
    let active = true;
    if (outcome) {
      const url = new URL(location.href);
      url.searchParams.delete('banking');
      window.history.replaceState(window.history.state, '', url);
    }
    void status().then((data) => { if (active) setView(data); }).catch((e) => {
      if (active && e instanceof ApiRequestError && e.code.startsWith('bank_')) setError(e.message);
    });
    return () => { active = false; };
  }, [outcome]);

  if (!view || view.mode === 'disabled') return error ? <p role="alert">{error}</p> : null;

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError('');
    try {
      await work();
    } catch (e) {
      if (e instanceof ApiRequestError && [401, 403].includes(e.status)) setView(null);
      if (e instanceof ApiRequestError && e.code === 'bank_expired') setView(await status().catch(() => null));
      setError(e instanceof ApiRequestError && e.code.startsWith('bank_') ? e.message : 'No se pudo completar la operación. Inténtalo de nuevo.');
    } finally {
      setBusy('');
    }
  }

  const catalogue = (code: string) => run('banks', async () => {
    const list = await apiFetch<string[]>(`/banking/banks?country=${encodeURIComponent(code)}`, {}, 'v2');
    setBanks(list);
    setCountry(code);
    setSelected('');
  });

  const authorize = () => run('auth', async () => {
    const { url } = await apiFetch<{ url: string }>('/banking/authorizations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ country, bank: selected, channel: 'web' }),
    }, 'v2');
    if (!url.startsWith('https://auth.enablebanking.com/')) throw new Error('Invalid authorization URL');
    window.location.assign(url);
  });

  const refresh = (row: Connection, accountId: string) => run(accountId, async () => {
    const updated = await apiFetch<Connection>(
      `/banking/connections/${row.id}/accounts/${accountId}/balance`, { method: 'POST' }, 'v2',
    );
    setView({ ...view, connections: view.connections.map((item) => item.id === row.id ? updated : item) });
  });

  const disconnect = (row: Connection) => run('remove', async () => {
    try {
      await apiFetch<void>(`/banking/connections/${row.id}`, { method: 'DELETE' }, 'v2');
      setView({ ...view, connections: view.connections.filter((item) => item.id !== row.id) });
    } finally {
      setRemove(null);
    }
  });

  return (
    <section className="mb-8 rounded-3xl border border-slate-200 bg-white p-5 shadow-soft md:p-6" aria-label="Mis bancos">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl bg-brand-50 p-3 text-brand-700"><Landmark aria-hidden="true" /></div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-widest text-brand-700">Enable Banking · {view.mode === 'sandbox' ? 'Pruebas' : 'Solo lectura'}</p>
            <h2 className="text-xl font-bold text-slate-950">Mis bancos</h2>
          </div>
        </div>
        <button type="button" className={primary} disabled={!!busy} aria-expanded={!!banks}
          onClick={() => banks ? setBanks(null) : void catalogue(country)}>
          {banks ? 'Cerrar lista' : busy === 'banks' ? 'Buscando bancos…' : <><Plus className="mr-1 inline" size={16} />Conectar banco</>}
        </button>
      </div>
      <p className="mt-3 text-sm text-slate-600">Consulta tus saldos en euros. Se muestran aparte del patrimonio manual para evitar duplicados.</p>
      {view.mode === 'sandbox' && <p className="mt-2 text-sm font-medium text-amber-800">Entorno de pruebas. Usa solo datos ficticios.</p>}
      {outcome === 'linked' && view.connections.length > 0 && <p className="mt-2 text-sm text-emerald-700" role="status">Banco vinculado. Ya puedes consultar tus saldos.</p>}
      {(outcome === 'failed' || outcome === 'no-eur') && <p className="mt-2 text-sm text-rose-700" role="alert">
        {outcome === 'failed' ? 'No se ha completado la autorización. Vuelve a intentarlo.' : 'El banco no ha proporcionado cuentas en euros con acceso a saldos.'}
      </p>}
      {error && <p role="alert" className="mt-3 text-sm font-medium text-rose-700">{error}</p>}
      {banks && (
        <div className="mt-4 rounded-2xl bg-slate-50 p-4">
          <div className="flex flex-wrap items-end gap-3 text-sm font-medium text-slate-700">
            <label>País
              <select className={field} disabled={!!busy} value={country} onChange={(e) => void catalogue(e.target.value)}>
                {Object.entries(countries).map(([code, name]) => <option value={code} key={code}>{name}</option>)}
              </select>
            </label>
            <label className="min-w-0 flex-auto">Entidad
              <select className={field} disabled={!!busy} value={selected} onChange={(e) => setSelected(e.target.value)}>
                <option value="">{banks.length ? 'Elige tu banco' : 'Sin entidades disponibles'}</option>
                {banks.map((name) => <option key={name}>{name}</option>)}
              </select>
            </label>
            <button type="button" disabled={!selected || !!busy} className={primary} onClick={() => void authorize()}>
              {busy === 'auth' ? 'Abriendo…' : 'Continuar con Enable Banking'}
            </button>
          </div>
          <p className="mt-3 text-sm text-slate-600">Te redirigiremos para que autorices únicamente la consulta de saldos. Smart Expense AI no pide tus claves bancarias.</p>
        </div>
      )}
      {view.connections.map((row) => (
        <article className="mt-5 border-t border-slate-100 pt-4" key={row.id}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-bold text-slate-900">{row.bank} · {row.country}</h3>
            <button type="button" disabled={!!busy} className="py-2 text-sm font-semibold text-rose-700" onClick={() => setRemove(row)}>Desconectar banco</button>
          </div>
          <p className={row.expired ? 'text-sm text-rose-700' : 'text-sm text-slate-500'}>{row.expired
            ? 'Autorización caducada. Desconecta el banco y vuelve a vincularlo.'
            : `Acceso hasta el ${new Date(row.validUntil).toLocaleDateString('es-ES')}`}</p>
          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            {row.accounts.map(({ id, lastFour, balance }, index) => (
              <div key={id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-50 p-4">
                <div>
                  <p className="text-sm font-semibold text-slate-700">Cuenta {lastFour ? `•••• ${lastFour}` : index + 1}</p>
                  {balance && <>
                    <p className="mt-1 text-2xl font-bold tabular-nums text-slate-950">{formatMoneyInput(balance.amount)}</p>
                    <p className="mt-1 text-xs text-slate-600">{balance.kind.endsWith('AV') ? 'Disponible' : 'Contable'} · Consulta del {new Date(balance.fetchedAt).toLocaleString('es-ES')}</p>
                  </>}
                </div>
                {!row.expired && <button type="button" disabled={!!busy} className={secondary} onClick={() => void refresh(row, id)}>
                  {busy === id ? 'Consultando…' : balance ? 'Actualizar saldo' : 'Consultar saldo'}
                </button>}
              </div>
            ))}
          </div>
        </article>
      ))}
      <ConfirmDialog isOpen={!!remove} title={`Desconectar ${remove?.bank ?? ''}`}
        description="Se cerrará la sesión bancaria y se borrarán los saldos consultados. Tus cuentas manuales se conservarán."
        confirmLabel="Desconectar" isConfirming={busy === 'remove'} onCancel={() => setRemove(null)}
        onConfirm={() => { if (remove) void disconnect(remove); }} />
    </section>
  );
}
