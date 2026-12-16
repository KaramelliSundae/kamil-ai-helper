import {
  AlertDialog,
  Button,
  Column,
  FilledTonalButton,
  LoadingIndicator,
  OutlinedButton,
  OutlinedTextField,
  Row,
  Spacer,
  Switch,
  Text,
  TextButton,
  useMaterialColors,
  useNativeState,
} from '@expo/ui/jetpack-compose';
import { fillMaxSize, fillMaxWidth, height, padding, verticalScroll, weight } from '@expo/ui/jetpack-compose/modifiers';
import { useEffect, useState } from 'react';
import { Linking } from 'react-native';
import type { ImageSourcePropType } from 'react-native';

import { ServerReport } from '../aziz';
import { ServerStatus } from '../ServerStatus';
import { api, Connection, GeminiSettings, saveConnection, ServerConnection } from '../api';
import { askForNotifications, notificationsAllowed, sendTestNotification } from '../background';
import { icons } from '../icons';
import { checkMailAccount, forgetMail, mailProblem, parseMailHost } from '../phone/mail';
import { ModelList, PROVIDER_CHOICES, PROVIDER_HINTS } from '../ModelPicker';
import { cleanBaseUrl, ModelOption, modelOptions, Provider } from '../phone/cloud';
import { CalendarStatus, DEFAULT_GEMINI_MODEL, loadCalendarStatus, loadGoogleConnected, loadMailSettings, loadPhoneSettings, saveCalendarStatus, saveGoogleConnected, saveMailAccount, saveMailToGemini } from '../phone/settings';
import { googleProblem } from '../../modules/google-auth';
import { connectGoogleAll } from '../phone/calendar';
import { readState } from '../phone/store';
import { poll } from '../phone/watcher';
import { connectPhone, forgetPhone } from '../phone/setup';
import { Choices, Header, Notice, Panel, ShapeIcon, shapes, SectionTitle } from '../ui';
import { setWallColor, useRoomPrefs } from '../roomPrefs';
import { UpdatePanel } from '../UpdatePanel';
import { WallColorPicker } from '../WallColorPicker';

type Props = { connection: Connection | null; onSaved: (connection: Connection | null) => void };

function Field({ label, placeholder, state, onChange, secret, uri }: {
  label: string;
  placeholder?: string;
  state: ReturnType<typeof useNativeState<string>>;
  onChange: (value: string) => void;
  secret?: boolean;
  uri?: boolean;
}) {
  return (
    <OutlinedTextField
      value={state}
      onValueChange={onChange}
      singleLine
      visualTransformation={secret ? 'password' : undefined}
      keyboardOptions={{ keyboardType: secret ? 'password' : uri ? 'uri' : 'text', autoCorrectEnabled: false }}
      modifiers={[fillMaxWidth()]}>
      <OutlinedTextField.Label>
        <Text>{label}</Text>
      </OutlinedTextField.Label>
      {placeholder ? (
        <OutlinedTextField.Placeholder>
          <Text>{placeholder}</Text>
        </OutlinedTextField.Placeholder>
      ) : null}
    </OutlinedTextField>
  );
}

function Hint({ children }: { children: string }) {
  const colors = useMaterialColors();
  return (
    <Text color={colors.onSurfaceVariant} style={{ typography: 'bodySmall' }}>
      {children}
    </Text>
  );
}

function Busy({ busy, label, enabled, onClick }: { busy: boolean; label: string; enabled: boolean; onClick: () => void }) {
  return (
    <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
      <Button enabled={enabled && !busy} onClick={onClick} modifiers={[weight(1)]}>
        <Text>{busy ? 'Bekle…' : label}</Text>
      </Button>
      {busy ? <LoadingIndicator /> : null}
    </Row>
  );
}

/** No server at all: Canvas and Gemini straight from this phone. */
function PhonePanel({ connection, onSaved }: Props) {
  const urlState = useNativeState('');
  const tokenState = useNativeState('');
  const keyState = useNativeState('');
  const modelState = useNativeState(DEFAULT_GEMINI_MODEL);
  const [url, setUrl] = useState('');
  const [token, setToken] = useState('');
  const [key, setKey] = useState('');
  const [model, setModel] = useState(DEFAULT_GEMINI_MODEL);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [provider, setProvider] = useState<Provider>('gemini');
  const baseUrlState = useNativeState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [fetching, setFetching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState(false);

  useEffect(() => {
    loadPhoneSettings().then((saved) => {
      urlState.set(saved.canvasUrl);
      tokenState.set(saved.canvasToken);
      keyState.set(saved.geminiKey);
      modelState.set(saved.geminiModel);
      setUrl(saved.canvasUrl);
      setToken(saved.canvasToken);
      setKey(saved.geminiKey);
      setModel(saved.geminiModel);
      setProvider(saved.provider);
      baseUrlState.set(saved.baseUrl);
      setBaseUrl(saved.baseUrl);
    }, () => undefined);
  }, [baseUrlState, keyState, modelState, tokenState, urlState]);

  const pickModel = (id: string) => {
    modelState.set(id);
    setModel(id);
  };

  const fetchModels = async () => {
    setFetching(true);
    setError(null);
    try {
      const address = provider === 'custom' ? cleanBaseUrl(baseUrl) : '';
      if (address === null) throw new Error('Servis adresini https:// ile yaz.');
      const options = await modelOptions({ provider, key: key.trim(), baseUrl: address }, (await readState()).meta.quotaSeen);
      setModels(options);
      if (options.length && !options.some((option) => option.id === model)) pickModel(options[0].id);
    } catch (reason) {
      setModels([]);
      setError(reason instanceof Error ? reason.message : 'Modeller alınamadı.');
    } finally {
      setFetching(false);
    }
  };

  const chooseProvider = (next: Provider) => {
    setProvider(next);
    setModels([]);
    keyState.set('');
    setKey('');
    pickModel(next === 'gemini' ? DEFAULT_GEMINI_MODEL : '');
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await connectPhone({ canvasUrl: url, canvasToken: token, provider, baseUrl, geminiKey: key, geminiModel: model });
      modelState.set(result.model);
      setModel(result.model);
      setModels(result.models);
      await saveConnection({ mode: 'phone' });
      onSaved({ mode: 'phone' });
      setMessage(
        `Hazır: ${result.name || 'Canvas'} bağlandı, ${result.items} kayıt okundu.` +
          (key.trim() ? ` Kamil ${result.model} ile çalışacak.` : ' Model anahtarı olmadan sohbet kapalı.'),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Kurulamadı.');
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    setConfirmForget(false);
    await forgetPhone();
    for (const state of [urlState, tokenState, keyState]) state.set('');
    setUrl('');
    setToken('');
    setKey('');
    if (connection?.mode === 'phone') onSaved(null);
    setMessage('Bu telefondaki tüm Kamil verileri ve anahtarlar silindi.');
  };

  return (
    <Panel>
      <SectionTitle icon={icons.today} title="Telefon" />
      <Hint>Sunucu gerekmez: telefon Canvas'a ve seçtiğin modele kendisi bağlanır, verileri yalnızca bu telefonda tutar. Okul mailini ve Google hesabını (görevler ve takvim) aşağıdan ekleyebilirsin.</Hint>
      <Field label="Canvas adresi" placeholder="https://canvas.okulun.edu" state={urlState} onChange={setUrl} uri />
      <Field label="Canvas erişim belirteci" state={tokenState} onChange={setToken} secret />
      <Hint>Canvas'ta Hesap → Ayarlar → Yeni erişim belirteci. Kamil bununla yalnızca okur, hiçbir şey göndermez.</Hint>
      <Text style={{ typography: 'titleSmall', fontWeight: '700' }}>Yapay zeka modeli</Text>
      <Choices value={provider} onChange={chooseProvider} options={PROVIDER_CHOICES} />
      {provider === 'custom' ? <Field label="Servis adresi" placeholder="https://api.servis.com/v1" state={baseUrlState} onChange={setBaseUrl} uri /> : null}
      <Field label="API anahtarı (isteğe bağlı)" state={keyState} onChange={setKey} secret />
      <Hint>{PROVIDER_HINTS[provider]}</Hint>
      <FilledTonalButton enabled={key.trim().length > 0 && !fetching} onClick={() => void fetchModels()}>
        <Text>{fetching ? 'Modeller getiriliyor…' : 'Modelleri getir'}</Text>
      </FilledTonalButton>
      <ModelList options={models} value={model} provider={provider} onPick={pickModel} />
      <Field label="Model" state={modelState} onChange={setModel} />
      <Spacer modifiers={[height(4)]} />
      <Busy busy={busy} label="Kaydet ve başla" enabled={url.trim().length > 0 && token.trim().length > 0} onClick={() => void save()} />
      {message ? <Notice>{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {connection?.mode === 'phone' ? (
        <OutlinedButton onClick={() => setConfirmForget(true)}>
          <Text>Bu telefondaki verileri sil</Text>
        </OutlinedButton>
      ) : null}
      {confirmForget ? (
        <AlertDialog onDismissRequest={() => setConfirmForget(false)}>
          <AlertDialog.Title>
            <Text>Her şey silinsin mi?</Text>
          </AlertDialog.Title>
          <AlertDialog.Text>
            <Text>Canvas belirteci, model anahtarı, Google izni, sohbetler, notlar ve taslaklar bu telefondan silinir. Canvas'taki hiçbir şey değişmez.</Text>
          </AlertDialog.Text>
          <AlertDialog.ConfirmButton>
            <TextButton onClick={() => void forget()}>
              <Text>Sil</Text>
            </TextButton>
          </AlertDialog.ConfirmButton>
          <AlertDialog.DismissButton>
            <TextButton onClick={() => setConfirmForget(false)}>
              <Text>Vazgeç</Text>
            </TextButton>
          </AlertDialog.DismissButton>
        </AlertDialog>
      ) : null}
    </Panel>
  );
}

const GOOGLE_PERMISSIONS = 'https://myaccount.google.com/permissions';
const GOOGLE_STEPS = [
  "1. Birazdan Google'ın izin ekranı açılacak. Görevlerinin ve takviminin durduğu hesabı seç.",
  '2. "Google bu uygulamayı doğrulamadı" uyarısı çıkarsa Gelişmiş\'e, sonra uygulamaya git\'e bas.',
  '3. Görevler ve takvim izinlerini onayla. Kamil yalnızca senin seçtiğin görevi ve etkinliği ekler; takvimini okumaz, Gmail ve Drive\'a erişemez.',
  '4. İzin ekranı hiç açılmazsa ya da hata verirse: Google hesap izinlerinden Kamil\'i kaldır, buraya dönüp yeniden dene.',
  '5. Bağlanmasa da sorun yok: görev paylaşım ekranıyla, etkinlik telefonunun takvim uygulamasında hazır doldurulmuş açılarak eklenir.',
];

/**
 * Optional, one connection for Tasks and the calendar: without it a task goes out through the share sheet and an event opens
 * in the phone's calendar app. Android keeps the permission; nothing secret is stored here. When Google refuses the calendar,
 * this is where the student connects again.
 */
function PhoneGooglePanel() {
  const colors = useMaterialColors();
  const [connected, setConnected] = useState(false);
  const [calendar, setCalendar] = useState<CalendarStatus>('');
  const [showSteps, setShowSteps] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    loadGoogleConnected().then(setConnected, () => undefined);
    loadCalendarStatus().then(setCalendar, () => undefined);
  };
  useEffect(load, []);

  const connect = async () => {
    setShowSteps(false);
    setBusy(true);
    setError(null);
    try {
      await connectGoogleAll();
    } catch (reason) {
      setError(googleProblem(reason));
    } finally {
      setBusy(false);
      load();
    }
  };

  const disconnect = async () => {
    await saveGoogleConnected(false);
    await saveCalendarStatus('off');
    load();
  };

  // Tasks connected, but the calendar was never given or was refused: the same one button asks for both again.
  const calendarMissing = connected && calendar !== 'ok';
  return (
    <Panel>
      <SectionTitle icon={icons.addTask} title="Google: Görevler ve Takvim" />
      {connected ? (
        <>
          <Text color={colors.primary} style={{ typography: 'bodyMedium', fontWeight: '600' }}>
            {calendarMissing ? 'Görevler bağlı: doğrudan eklenir.' : 'Bağlı: görevler ve seçtiğin etkinlikler doğrudan eklenir.'}
          </Text>
          {calendar === 'failed' ? (
            <Notice tone="error">Takvim izni çalışmadı, bu yüzden etkinlikler takvim uygulamasında açılıyor. İzni yeniden bağlayabilirsin.</Notice>
          ) : calendarMissing ? (
            <Hint>Takvim izni henüz verilmedi: etkinlikler şimdilik takvim uygulamasında açılır. Aşağıdaki düğme görev ve takvim izinlerini birlikte yeniler.</Hint>
          ) : null}
          <Busy busy={busy} label="Yeniden bağla" enabled onClick={() => setShowSteps(true)} />
          <OutlinedButton onClick={() => void disconnect()}>
            <Text>Bağlantıyı kaldır</Text>
          </OutlinedButton>
          <Hint>Kamil bu telefonda artık görev ve etkinlik eklemez. İzni tamamen silmek için Google hesap izinlerine git.</Hint>
          <TextButton onClick={() => void Linking.openURL(GOOGLE_PERMISSIONS)}>
            <Text>Google hesap izinleri</Text>
          </TextButton>
        </>
      ) : (
        <>
          <Hint>Bağlanmadan da çalışır: görev için paylaşım ekranı, etkinlik için telefonunun takvim uygulaması açılır. Bağlanırsan görev tarihiyle, etkinlik de doğrudan eklenir. Gemini anahtarı bunun yerine geçmez.</Hint>
          <Busy busy={busy} label="Google hesabına bağlan" enabled onClick={() => setShowSteps(true)} />
        </>
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {showSteps ? (
        <AlertDialog onDismissRequest={() => setShowSteps(false)}>
          <AlertDialog.Title>
            <Text>Google hesabına bağlanma</Text>
          </AlertDialog.Title>
          <AlertDialog.Text>
            <Text>{GOOGLE_STEPS.join('\n\n')}</Text>
          </AlertDialog.Text>
          <AlertDialog.ConfirmButton>
            <TextButton onClick={() => void connect()}>
              <Text>Devam et</Text>
            </TextButton>
          </AlertDialog.ConfirmButton>
          <AlertDialog.DismissButton>
            <TextButton onClick={() => setShowSteps(false)}>
              <Text>Vazgeç</Text>
            </TextButton>
          </AlertDialog.DismissButton>
        </AlertDialog>
      ) : null}
    </Panel>
  );
}

/** School mail on the phone itself: read-only, over TLS only, and kept from Gemini unless the student says otherwise. */
function PhoneMailPanel({ connection }: { connection: Connection | null }) {
  const colors = useMaterialColors();
  const hostState = useNativeState('');
  const userState = useNativeState('');
  const passwordState = useNativeState('');
  const [host, setHost] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [connected, setConnected] = useState(false);
  const [toGemini, setToGemini] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadMailSettings().then((saved) => {
      hostState.set(saved.host);
      setHost(saved.host);
      userState.set(saved.user);
      setUser(saved.user);
      setConnected(!!saved.host);
      setToGemini(saved.toGemini);
    });
    void readState().then((state) => setError(state.meta.mailError ?? null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const { mailProtocol } = await loadPhoneSettings();
      const count = await checkMailAccount({ host: host.trim(), user: user.trim(), password }, mailProtocol);
      await saveMailAccount(host.trim(), user.trim(), password);
      passwordState.set('');
      setPassword('');
      setConnected(true);
      setMessage(`Bağlandı. Gelen kutusunda ${count} mail var. Son iki hafta sessizce okunacak, yeni gelenler Bildirimler'de görünür.`);
      if (connection?.mode === 'phone') void poll().catch(() => undefined);
    } catch (reason) {
      setError(mailProblem(reason));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    await forgetMail();
    hostState.set('');
    setHost('');
    userState.set('');
    setUser('');
    passwordState.set('');
    setPassword('');
    setConnected(false);
    setToGemini(false);
    setError(null);
    setMessage('Mail hesabı ve okunan mailler bu telefondan silindi.');
  };

  return (
    <Panel>
      <SectionTitle icon={icons.mail} title="Okul maili" />
      <Hint>Telefon mailini kendisi okur, yalnızca şifreli bağlantıyla. Okunmamış mail okunmamış kalır, Kamil mail silmez. Yalnızca Gönder'e bastığın maili okul hesabınla yollar ve kopyasını Gönderilmiş klasörüne koyar. Şifren yalnızca bu telefonda, şifreli durur.</Hint>
      <Field label="Mail sunucusu (IMAP)" placeholder="posta.okulun.edu.tr" state={hostState} onChange={setHost} uri />
      <Field label="Kullanıcı adı veya mail adresi" state={userState} onChange={setUser} uri />
      <Field label={connected ? 'Şifre (değiştirmek için)' : 'Şifre'} state={passwordState} onChange={setPassword} secret />
      <Hint>Sunucu adını okulunun bilgi işleminden öğrenebilirsin. Gmail gibi servisler normal şifre yerine uygulama şifresi ister.</Hint>
      {connected ? (
        <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
          <Column modifiers={[weight(1)]}>
            <Text color={colors.onSurface} style={{ typography: 'titleSmall' }}>Okul maili bulut modele gitsin</Text>
            <Hint>Kapalıyken mailler yalnızca Bildirimler'de durur, sohbette bulut model görmez. Açarsan Kamil'in okuduğu mail metinleri seçtiğin sağlayıcıya gider.</Hint>
          </Column>
          <Switch
            value={toGemini}
            onCheckedChange={(on) => {
              setToGemini(on);
              void saveMailToGemini(on);
            }}
          />
        </Row>
      ) : null}
      <Busy
        busy={busy}
        label={connected ? 'Kaydet ve dene' : 'Bağlan'}
        enabled={!!parseMailHost(host) && user.trim().length > 0 && password.length > 0}
        onClick={() => void save()}
      />
      {connected ? (
        <OutlinedButton onClick={() => void remove()}>
          <Text>Mail hesabını kaldır</Text>
        </OutlinedButton>
      ) : null}
      {message ? <Notice>{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Panel>
  );
}

/** Your own always-on server: it also reads school mail, inside its sandbox. */
function ServerPanel({ connection, onSaved }: Props) {
  const current = connection?.mode === 'server' ? connection : null;
  const serverState = useNativeState(current?.server ?? '');
  const tokenState = useNativeState(current?.token ?? '');
  const [server, setServer] = useState(current?.server ?? '');
  const [token, setToken] = useState(current?.token ?? '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    const next: ServerConnection = { mode: 'server', server: server.trim(), token: token.trim() };
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.chatSetup(next); // only a connection that answers is kept
      await saveConnection(next);
      onSaved(next);
      setMessage('Bağlandı.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Bağlanılamadı.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel>
      <SectionTitle icon={icons.dns} title="Sunucu" />
      <Hint>Her zaman açık bir bilgisayarda çalışan Kamil sunucusu. Okul mailini de okur, bildirimleri o hazırlar.</Hint>
      <Field label="Adres" placeholder="http://192.168.1.20:8420" state={serverState} onChange={setServer} uri />
      <Field label="Token" state={tokenState} onChange={setToken} secret />
      <Hint>Token, sunucuda set-secrets.sh ilk çalıştığında bir kez gösterilir.</Hint>
      <Spacer modifiers={[height(4)]} />
      <Busy busy={busy} label="Kaydet ve bağlan" enabled={server.trim().length > 0 && token.trim().length > 0} onClick={() => void save()} />
      {message ? <Notice>{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Panel>
  );
}

/** Gemini on the server: the key is checked by the server with Google and kept there, not on the phone. */
function ServerGeminiPanel({ connection }: { connection: ServerConnection }) {
  const colors = useMaterialColors();
  const keyState = useNativeState('');
  const modelState = useNativeState('');
  const [key, setKey] = useState('');
  const [model, setModel] = useState('');
  const [settings, setSettings] = useState<GeminiSettings | null>(null);
  const [models, setModels] = useState<ModelOption[]>([]);
  const [provider, setProvider] = useState<Provider>('gemini');
  const baseUrlState = useNativeState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const show = (next: GeminiSettings) => {
    setSettings(next);
    modelState.set(next.model);
    setModel(next.model);
    setProvider(next.provider ?? 'gemini');
    baseUrlState.set(next.baseUrl ?? '');
    setBaseUrl(next.baseUrl ?? '');
  };

  const pickModel = (id: string) => {
    modelState.set(id);
    setModel(id);
  };

  useEffect(() => {
    api.geminiSettings(connection).then((found) => {
      show(found);
      if (found.connected) api.cloudModels(connection).then(setModels, () => undefined);
    }, () => setSettings(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection]);

  const act = async (action: () => Promise<GeminiSettings>) => {
    setBusy(true);
    setError(null);
    try {
      show(await action());
      keyState.set('');
      setKey('');
      setModels(await api.cloudModels(connection).catch(() => []));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Kaydedilemedi.');
    } finally {
      setBusy(false);
    }
  };

  if (!settings) return null;
  return (
    <Panel>
      <SectionTitle icon={icons.cloud} title="Bulut model" />
      <Text color={settings.connected ? colors.primary : colors.onSurfaceVariant} style={{ typography: 'bodyMedium', fontWeight: '600' }}>
        {settings.connected ? `Bağlı: ${settings.model}${settings.source === 'server' ? ' (anahtar sunucuda ayarlı)' : ''}` : 'Bağlı değil'}
      </Text>
      {settings.source !== 'server' ? <Choices value={provider} onChange={(next) => { setProvider(next); setModels([]); pickModel(''); }} options={PROVIDER_CHOICES} /> : null}
      {provider === 'custom' ? <Field label="Servis adresi" placeholder="https://api.servis.com/v1" state={baseUrlState} onChange={setBaseUrl} uri /> : null}
      {settings.source !== 'server' ? <Field label="API anahtarı" state={keyState} onChange={setKey} secret /> : null}
      <Hint>{PROVIDER_HINTS[provider]}</Hint>
      <ModelList options={models} value={model} provider={provider} onPick={pickModel} />
      <Field label="Model" state={modelState} onChange={setModel} />
      {settings.connected ? (
        <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
          <Column modifiers={[weight(1)]}>
            <Text color={colors.onSurface} style={{ typography: 'titleSmall' }}>Okul maili bulut modele gitsin</Text>
            <Hint>Kapalıyken bulut model maillerini görmez. Açarsan mail metinleri seçtiğin sağlayıcıya gider.</Hint>
          </Column>
          <Switch value={settings.mailAllowed} onCheckedChange={(on) => void act(() => api.setGeminiSettings(connection, { mailAllowed: on }))} />
        </Row>
      ) : null}
      <Busy
        busy={busy}
        label={key.trim() ? 'Anahtarı kaydet' : 'Modeli kaydet'}
        enabled={key.trim().length > 0 || (settings.connected && model.trim().length > 0)}
        onClick={() => void act(() => api.setGeminiSettings(connection, key.trim() ? { key: key.trim(), model: model.trim() || undefined, provider, baseUrl: provider === 'custom' ? baseUrl.trim() : undefined } : { model: model.trim() }))}
      />
      {settings.connected && settings.source === 'app' ? (
        <OutlinedButton onClick={() => void act(() => api.deleteGeminiKey(connection))}>
          <Text>Anahtarı sunucudan sil</Text>
        </OutlinedButton>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </Panel>
  );
}

const SYLLABUS_CHOICES = [
  { value: 1, label: 'Her gün' },
  { value: 7, label: 'Haftada bir' },
  { value: 0, label: 'Kapalı' },
];

/** A course's syllabus often goes up weeks into the term, so a course without one is looked at again. How often is up to the student. */
function SyllabusCheckPanel({ connection }: { connection: Connection }) {
  const colors = useMaterialColors();
  const [days, setDays] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    api.syllabusCheck(connection).then((reply) => { if (live) setDays(reply.days); }, () => undefined);
    return () => { live = false; };
  }, [connection]);
  if (days === null) return null; // an older server has no such setting
  const choose = (next: number) => {
    setDays(next);
    void api.setSyllabusCheck(connection, next).catch(() => undefined);
  };
  return (
    <Panel>
      <SectionTitle icon={icons.school} title="Sınav taraması" />
      <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium' }}>
        {connection.mode === 'phone'
          ? "Duyurular her kontrolde taranır. Syllabus'u henüz bulunmayan dersler ise burada seçtiğin sıklıkla yeniden bakılır; bulununca bir daha bakılmaz. Her dosya bir Gemini isteği harcar. Kapalıyken Gemini'ye dosya gitmez."
          : "Duyurular her kontrolde taranır. Syllabus'u henüz bulunmayan dersler ise burada seçtiğin sıklıkla yeniden bakılır; bulununca bir daha bakılmaz. Dosyalar sunucunda okunur, API ücreti yoktur."}
      </Text>
      <Choices value={days} onChange={choose} options={SYLLABUS_CHOICES} />
    </Panel>
  );
}

/** Cheap heuristics, a model only above a threshold: never a hard keyword trigger. A switch to turn it off
 * entirely, in case it ever gets something wrong. */
function SpamFilterPanel({ connection }: { connection: Connection }) {
  const colors = useMaterialColors();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    api.spamFilterSetting(connection).then((reply) => { if (live) setEnabled(reply.enabled); }, () => undefined);
    return () => { live = false; };
  }, [connection]);
  if (enabled === null) return null; // an older server has no such setting
  return (
    <Panel>
      <SectionTitle icon={icons.error} title="Spam filtresi" />
      <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
        <Column modifiers={[weight(1)]}>
          <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium' }}>
            Mailler oltalama (phishing) belirtisi taşıyıp taşımadığına bakılarak taranır: tek bir kelime değil,
            birkaç şüpheli belirtinin birlikte görülmesi gerekir. Şüpheli bulunan mailde bağlantı 15 saniye
            açılmaz. Hiçbir bağlantı tıklanmaz ya da sunucudan getirilmez; yalnızca metin okunur.
          </Text>
        </Column>
        <Switch
          value={enabled}
          onCheckedChange={(on) => {
            setEnabled(on);
            void api.setSpamFilterSetting(connection, on).catch(() => undefined);
          }}
        />
      </Row>
    </Panel>
  );
}

const MAIL_PROTOCOL_EXPLAINER = [
  'Gönderilmiş klasöründeki mailler konuşmalara eklenmez: POP3\'te klasör kavramı yok, yalnızca gelen kutusu okunur.',
  'İlk bağlantıda ya da uzun bir araya gelince "son 14 gün" yerine "son 100 mail" alınır: POP3\'te tarihe göre süzmek her mailin başlığını tek tek açmayı gerektirir.',
  'Bu geçici bir çözüm: kapatman gerekmez, IMAP tekrar çalışır hale gelince kendisi otomatik tercih edilmeye devam eder. Bu anahtar yalnızca IMAP çalışırken de POP3\'ü zorlamak için var.',
].join('\n\n');

/** IMAP arızalandığında otomatik POP3'e geçiş zaten her pollda kendiliğinden olur. Bu, onun üstüne, isteğe
 * bağlı bir manuel zorlama anahtarı: IMAP çalışsa da POP3'ü kullanmaya zorlar. */
function MailProtocolPanel({ connection }: { connection: Connection }) {
  const colors = useMaterialColors();
  const [mode, setMode] = useState<'auto' | 'pop3' | null>(null);
  const [active, setActive] = useState<string>('imap');
  const [showInfo, setShowInfo] = useState(false);

  useEffect(() => {
    let live = true;
    api.mailProtocolSetting(connection).then((reply) => {
      if (!live) return;
      setMode(reply.mode === 'pop3' ? 'pop3' : 'auto');
      setActive(reply.active);
    }, () => undefined);
    return () => { live = false; };
  }, [connection]);

  if (mode === null) return null; // an older server has no such setting
  return (
    <Panel>
      <SectionTitle icon={icons.mail} title="Mail protokolü" />
      <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium' }}>
        {active === 'pop3'
          ? 'Şu an: POP3 kullanılıyor (IMAP\'a şu an erişilemiyor). IMAP çalışır hale gelince kendisi geri döner.'
          : 'Şu an: IMAP kullanılıyor.'}
      </Text>
      <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
        <Column modifiers={[weight(1)]}>
          <Text color={colors.onSurface} style={{ typography: 'titleSmall' }}>POP3'ü zorla kullan</Text>
          <Hint>IMAP çalışsa bile POP3 kullanılır. Normalde gerekmez: IMAP bozulduğunda bu zaten otomatik olur.</Hint>
        </Column>
        <Switch
          value={mode === 'pop3'}
          onCheckedChange={(on) => {
            const next = on ? 'pop3' : 'auto';
            setMode(next);
            void api.setMailProtocolSetting(connection, next).then((reply) => setActive(reply.active), () => undefined);
          }}
        />
      </Row>
      <TextButton onClick={() => setShowInfo(true)}>
        <Text>Bu ne anlama geliyor?</Text>
      </TextButton>
      {showInfo ? (
        <AlertDialog onDismissRequest={() => setShowInfo(false)}>
          <AlertDialog.Title>
            <Text>POP3 ne kaybettirir?</Text>
          </AlertDialog.Title>
          <AlertDialog.Text>
            <Text>{MAIL_PROTOCOL_EXPLAINER}</Text>
          </AlertDialog.Text>
          <AlertDialog.DismissButton>
            <TextButton onClick={() => setShowInfo(false)}>
              <Text>Anladım</Text>
            </TextButton>
          </AlertDialog.DismissButton>
        </AlertDialog>
      ) : null}
    </Panel>
  );
}

function KamilRoomPanel() {
  const colors = useMaterialColors();
  const room = useRoomPrefs();
  if (!room.clean) return null;
  return (
    <Panel>
      <SectionTitle icon={icons.palette} title="Kamil'in odası" />
      <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium' }}>
        Duvar rengini istediğin zaman değiştirebilirsin.
      </Text>
      <WallColorPicker value={room.wallColor} onChange={(next) => void setWallColor(next)} />
    </Panel>
  );
}

export function SettingsScreen({ connection, onSaved }: Props) {
  const colors = useMaterialColors();
  const [mode, setMode] = useState<'phone' | 'server'>(connection?.mode ?? 'phone');
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    notificationsAllowed().then(setAllowed, () => setAllowed(false));
  }, [connection]);

  return (
    <Column modifiers={[fillMaxSize(), verticalScroll(), padding(16, 0, 16, 24)]} verticalArrangement={{ spacedBy: 14 }}>
      <Header title="Ayarlar" />

      <Panel>
        <Text color={colors.onSurface} style={{ typography: 'titleMedium', fontWeight: '700' }}>
          Kamil nerede çalışsın?
        </Text>
        <Choices
          value={mode}
          onChange={setMode}
          options={[
            { value: 'phone', label: 'Sadece telefon' },
            { value: 'server', label: 'Kendi sunucum' },
          ]}
        />
      </Panel>

      {mode === 'phone' ? <PhonePanel connection={connection} onSaved={onSaved} /> : <ServerPanel connection={connection} onSaved={onSaved} />}
      {mode === 'phone' ? <PhoneMailPanel connection={connection} /> : null}
      {mode === 'phone' ? <PhoneGooglePanel /> : null}
      {mode === 'server' && connection?.mode === 'server' ? <ServerReport connection={connection} /> : null}
      {mode === 'server' && connection?.mode === 'server' ? <ServerStatus connection={connection} showModes /> : null}
      {mode === 'server' && connection?.mode === 'server' ? <ServerGeminiPanel connection={connection} /> : null}

      <Panel>
        <SectionTitle icon={icons.notifications} title="Bildirimler" />
        <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium' }}>
          {allowed
            ? 'Açık. Telefon yaklaşık 15 dakikada bir yenilere bakar; son tarih hatırlatmaları zamanında gelir. Gece 00:00–08:00 arası yalnızca son saatler bildirilir.'
            : 'Kapalı. Yeni ödev, son tarih ve önemli duyurular için izin ver.'}
        </Text>
        {allowed ? (
          <FilledTonalButton onClick={() => void sendTestNotification()}>
            <Text>Deneme bildirimi gönder</Text>
          </FilledTonalButton>
        ) : (
          <Button onClick={() => void askForNotifications().then(setAllowed)}>
            <Text>Bildirimlere izin ver</Text>
          </Button>
        )}
      </Panel>

      {connection ? <KamilRoomPanel /> : null}
      {connection ? <SyllabusCheckPanel connection={connection} /> : null}
      {connection ? <SpamFilterPanel connection={connection} /> : null}
      {connection ? <MailProtocolPanel connection={connection} /> : null}
      <UpdatePanel connection={connection} />
    </Column>
  );
}
