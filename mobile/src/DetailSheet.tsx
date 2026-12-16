import {
  Button,
  Box,
  Column,
  FilledTonalButton,
  FlowRow,
  HorizontalDivider,
  Icon,
  Image,
  LoadingIndicator,
  ModalBottomSheet,
  OutlinedButton,
  Row,
  Surface,
  Text,
  useMaterialColors,
} from '@expo/ui/jetpack-compose';
import {
  background,
  clip,
  fillMaxWidth,
  height,
  padding,
  paddingAll,
  Shapes,
  size,
  verticalScroll,
  weight,
} from '@expo/ui/jetpack-compose/modifiers';
import { useEffect, useRef, useState } from 'react';
import { Linking, useWindowDimensions } from 'react-native';

import { api, Attachment, Connection, ItemDetail } from './api';
import { appConfig } from './config';
import { ConfirmDialog } from './ConfirmDialog';
import { formatDate, tidyText, timeLeft } from './format';
import { icons } from './icons';
import { LinkDialog, MailBody } from './MailBody';
import { loadMailImage } from './mailImages';
import { hostOf, linkRisk, LinkRisk, mailPreview, splitSender } from './mailText';
import { isOutgoing } from './mailThread';
import { EventPicker } from './EventPicker';
import { TaskPicker } from './TaskPicker';
import { ReplyComposer } from './ReplyComposer';
import { groupedShape, Notice, rounded, shapes } from './ui';

/** What the list already knows, shown until the full record arrives (and kept when there is none). */
export type DetailTarget = { key: string; title: string; body?: string; url?: string; when?: string; earlier?: string[] };

const KIND_NAMES: Record<string, string> = {
  assignment: 'Ödev',
  quiz: 'Quiz',
  discussion: 'Tartışma',
  event: 'Etkinlik',
  announcement: 'Duyuru',
  message: 'Canvas mesajı',
  mail: 'Mail',
};
const WORK = new Set(['assignment', 'quiz', 'discussion']);
const UNREADABLE = '(açılamayan mail)';
const SHEET_GUTTER = 20;
const CARD_PADDING = 20;

export function DetailSheet({ connection, target, tasksEnabled, inTasks, onClose, onOpenDrafts, onChanged }: {
  connection: Connection;
  target: DetailTarget;
  tasksEnabled?: boolean;
  inTasks?: boolean;
  onClose: () => void;
  /** Where a reply draft waits for approval. */
  onOpenDrafts?: () => void;
  /** A reply went out: the list has something new. */
  onChanged?: () => void;
}) {
  const colors = useMaterialColors();
  const [detail, setDetail] = useState<ItemDetail | null>(null);
  const [earlier, setEarlier] = useState<ItemDetail[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [replying, setReplying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const [taskAdded, setTaskAdded] = useState(!!inTasks);
  const [picking, setPicking] = useState(false);
  const [findingEvents, setFindingEvents] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ url: string; host: string; risk: LinkRisk; spamReasons?: string[] } | null>(null);
  const [spamReasons, setSpamReasons] = useState<string[] | null>(null);
  // The native-rendered link card can hold on to the first `onLink` closure it was given rather than the latest
  // one, so `openLink` reads this ref (always current) instead of the `spamReasons` state directly.
  const spamReasonsRef = useRef<string[] | null>(null);
  useEffect(() => {
    spamReasonsRef.current = spamReasons;
  }, [spamReasons]);

  // Canvas gives these links, but they are still checked: only links under the school domain open without asking —
  // unless the mail itself was flagged, in which case every link in it goes through the dialog and its cooldown.
  const openLink = (link: string) => {
    const current = spamReasonsRef.current;
    const risk = linkRisk(link);
    if (risk.level === 'school' && !current) {
      void Linking.openURL(link);
      return;
    }
    setAsking({ url: link, host: hostOf(link), risk, spamReasons: current ?? undefined });
  };

  useEffect(() => {
    setExpanded({});
    let live = true;
    api
      .item(connection, target.key)
      .then(
        (found) => {
          if (!live) return;
          setDetail(found);
          if (found.inTasks !== undefined) setTaskAdded(found.inTasks);
          if (found.spam) {
            setSpamReasons(found.spam.reasons);
            // On demand only, never in the background: refines the cheap tier's guess now that the student is
            // actually looking at this one mail.
            api.spamCheck(connection, target.key).then((result) => { if (live) setSpamReasons(result.reasons); }, () => undefined);
          } else {
            setSpamReasons(null);
          }
        },
        () => live && setDetail(null), // reminders and alerts have no record behind them
      )
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [connection, target.key]);

  // The rest of a conversation, oldest first. One that cannot be read just stays out.
  const earlierKeys = (target.earlier ?? []).join('|');
  useEffect(() => {
    setExpanded({});
    let live = true;
    const keys = earlierKeys ? earlierKeys.split('|') : [];
    Promise.all(keys.map((key) => api.item(connection, key).catch(() => null))).then((found) => {
      if (live) setEarlier(found.filter((one): one is ItemDetail => !!one));
    });
    return () => {
      live = false;
    };
  }, [connection, earlierKeys]);

  const kind = detail?.kind ?? (target.key.startsWith('mail:') ? 'mail' : undefined);
  const mail = kind === 'mail';
  const isThread = mail && earlier.length > 0;
  const work = !!kind && WORK.has(kind);
  const url = detail?.url || target.url || '';
  // With a record, only its own text: an assignment without a description must not show the reminder's line.
  const body = tidyText(detail ? detail.body : target.body ?? '');
  const when = detail?.postedAt ?? target.when ?? null;
  const unreadable = detail?.title === UNREADABLE;
  const files = detail?.attachments ?? [];
  // Only an announcement or a mail needs the model to say what the task is, and only when asked: an assignment names itself.
  const remindable = !!tasksEnabled && !!detail && !work && !unreadable;
  // The calendar needs no Google account: without one the phone's own calendar app opens with the event filled in.
  const datable = !!detail && !work && !unreadable;
  const toggleMessage = (key: string, defaultOpen: boolean) => {
    setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? defaultOpen) }));
  };

  const addTask = async () => {
    setError(null);
    try {
      const { status } = await api.addTask(connection, target.key);
      if (status === 'shared') {
        setNote('Paylaşım ekranı açıldı: Tasks, Keep veya başka bir uygulamayı seçebilirsin.');
        return;
      }
      setNote(status === 'exists' ? "Zaten Google Tasks'ta." : "Google Tasks'a eklendi.");
      setTaskAdded(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Eklenemedi.');
    }
  };

  const removeTask = async () => {
    setConfirmRemove(false);
    setError(null);
    try {
      await api.removeTask(connection, target.key);
      setNote("Google Tasks'tan çıkarıldı.");
      setTaskAdded(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Çıkarılamadı.');
    }
  };

  return (
    <ModalBottomSheet onDismissRequest={onClose} skipPartiallyExpanded={mail} containerColor={colors.surfaceContainerLow}>
      <Column
        modifiers={[fillMaxWidth(), verticalScroll(), padding(SHEET_GUTTER, 0, SHEET_GUTTER, 32)]}
        verticalArrangement={{ spacedBy: 16 }}>
        <Column verticalArrangement={{ spacedBy: 6 }}>
          {kind ? (
            <Text color={colors.primary} style={{ typography: 'labelLarge', fontWeight: '700' }}>
              {isThread ? `Konuşma · ${earlier.length + 1} mesaj` : (KIND_NAMES[kind] ?? kind)}
            </Text>
          ) : null}
          <Text color={colors.onSurface} style={{ typography: 'headlineSmall', fontWeight: '700', lineBreak: 'heading' }}>
            {detail?.title ?? target.title}
          </Text>
        </Column>

        {error ? <Notice tone="error">{error}</Notice> : null}
        {note ? <Notice>{note}</Notice> : null}

        {mail ? (
          <Column verticalArrangement={{ spacedBy: 3 }} modifiers={[fillMaxWidth()]}>
            {earlier.map((message, index) => (
              <MailMessageCard
                key={message.key}
                connection={connection}
                itemKey={message.key}
                sender={message.sender}
                when={message.postedAt}
                body={tidyText(message.body)}
                files={message.attachments ?? []}
                spamReasons={message.spam?.reasons}
                expanded={expanded[message.key] ?? false}
                collapsible
                onToggle={() => toggleMessage(message.key, false)}
                shape={groupedShape(index === 0, false)}
              />
            ))}
            <MailMessageCard
              connection={connection}
              itemKey={target.key}
              sender={detail?.sender ?? ''}
              when={when}
              body={body}
              files={files}
              spamReasons={spamReasons}
              loading={loading}
              unreadable={unreadable}
              expanded={expanded[target.key] ?? true}
              collapsible={isThread}
              onToggle={() => toggleMessage(target.key, true)}
              shape={isThread ? groupedShape(false, true) : rounded(24)}
            />
          </Column>
        ) : (
          <>
            <WorkInfo detail={detail} when={when} work={work} />
            <Surface color={colors.surfaceContainerLowest ?? colors.surface} shape={rounded(24)} modifiers={[fillMaxWidth()]}>
              <Column modifiers={[paddingAll(CARD_PADDING)]}>
                {loading ? (
                  <LoadingIndicator modifiers={[paddingAll(16)]} />
                ) : body ? (
                  <MailBody body={body} />
                ) : (
                  <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyLarge' }}>
                    Açıklama yok.
                  </Text>
                )}
              </Column>
            </Surface>
            {files.length ? <Attachments connection={connection} files={files} /> : null}
          </>
        )}

        {findingEvents ? (
          <EventPicker
            connection={connection}
            itemKey={target.key}
            onCancel={() => setFindingEvents(false)}
            onAdded={(status) => {
              setFindingEvents(false);
              setNote(
                status === 'reconnect'
                  ? 'Google takvim izni çalışmadı, takvim uygulaması açıldı: etkinliği orada kaydet. İzni Ayarlar → Google Takvim\'den yeniden bağlayabilirsin.'
                  : status === 'opened'
                  ? 'Takvim uygulaması açıldı: etkinliği orada kaydetmeyi unutma.'
                  : status === 'exists' ? 'Bu etkinlik zaten takvimde.' : 'Takvime eklendi.',
              );
            }}
          />
        ) : null}
        {replying && detail?.replyTo ? (
          <ReplyComposer
            connection={connection}
            itemKey={target.key}
            title={detail.title}
            to={detail.replyTo}
            onSent={(sentCopy) => {
              setReplying(false);
              setNote(sentCopy ? 'Mail gönderildi, kopyası Gönderilmiş klasöründe.' : "Mail gönderildi, ama Gönderilmiş klasörüne kopya bırakılamadı. Yalnızca Kamil'de görünür.");
              onChanged?.();
            }}
            onSaved={() => {
              onClose();
              onOpenDrafts?.();
            }}
            onCancel={() => setReplying(false)}
          />
        ) : null}
        {picking ? (
          <TaskPicker
            connection={connection}
            itemKey={target.key}
            onCancel={() => setPicking(false)}
            onAdded={(status) => {
              setPicking(false);
              if (status === 'shared') {
                setNote('Paylaşım ekranı açıldı: Tasks, Keep veya başka bir uygulamayı seçebilirsin.');
                return;
              }
              setTaskAdded(true);
              setNote(status === 'exists' ? "Zaten Google Tasks'ta." : "Google Tasks'a eklendi.");
            }}
          />
        ) : null}
        <FlowRow horizontalArrangement={{ spacedBy: 8 }} verticalArrangement={{ spacedBy: 8 }}>
          {mail && detail?.replyTo && !replying ? (
            <Button onClick={() => { setNote(null); setReplying(true); }}>
              <Icon source={icons.mail} size={18} />
              <Text modifiers={[paddingAll(4)]}>Yanıtla</Text>
            </Button>
          ) : null}
          {datable && !findingEvents ? (
            <FilledTonalButton onClick={() => { setNote(null); setFindingEvents(true); }}>
              <Icon source={icons.event} size={18} />
              <Text modifiers={[paddingAll(4)]}>Takvime ekle</Text>
            </FilledTonalButton>
          ) : null}
          {(work && tasksEnabled || remindable) && taskAdded ? (
            <OutlinedButton onClick={() => setConfirmRemove(true)}>
              <Icon source={icons.taskDone} size={18} />
              <Text modifiers={[paddingAll(4)]}>Google Tasks'tan çıkar</Text>
            </OutlinedButton>
          ) : null}
          {work && tasksEnabled && !taskAdded ? (
            <FilledTonalButton onClick={() => void addTask()}>
              <Icon source={icons.addTask} size={18} />
              <Text modifiers={[paddingAll(4)]}>Google Tasks'a ekle</Text>
            </FilledTonalButton>
          ) : null}
          {remindable && !taskAdded && !picking ? (
            <FilledTonalButton onClick={() => { setNote(null); setPicking(true); }}>
              <Icon source={icons.addTask} size={18} />
              <Text modifiers={[paddingAll(4)]}>Hatırlatıcı ekle</Text>
            </FilledTonalButton>
          ) : null}
          {url ? (
            <OutlinedButton onClick={() => openLink(url)}>
              <Icon source={icons.openInNew} size={18} />
              <Text modifiers={[paddingAll(4)]}>Canvas'ta aç</Text>
            </OutlinedButton>
          ) : mail && appConfig().webmailUrl ? (
            <OutlinedButton onClick={() => openLink(appConfig().webmailUrl)}>
              <Icon source={icons.openInNew} size={18} />
              <Text modifiers={[paddingAll(4)]}>Webmailde aç</Text>
            </OutlinedButton>
          ) : null}
        </FlowRow>
      </Column>
      {asking ? <LinkDialog target={asking} onClose={() => setAsking(null)} /> : null}
      {confirmRemove ? (
        <ConfirmDialog
          title="Google Tasks'tan çıkarılsın mı?"
          text={`"${target.title}" görev listenden silinecek. Canvas'a ve mail kutuna bir şey olmaz.`}
          confirm="Çıkar"
          onConfirm={() => void removeTask()}
          onCancel={() => setConfirmRemove(false)}
        />
      ) : null}
    </ModalBottomSheet>
  );
}

function MailMessageCard({ connection, itemKey, sender, when, body, files, spamReasons, loading, unreadable, expanded, collapsible, onToggle, shape }: {
  connection: Connection;
  itemKey: string;
  sender: string;
  when: string | null;
  body: string;
  files: Attachment[];
  spamReasons?: string[] | null;
  loading?: boolean;
  unreadable?: boolean;
  expanded: boolean;
  collapsible: boolean;
  onToggle: () => void;
  shape: ReturnType<typeof groupedShape>;
}) {
  const colors = useMaterialColors();
  const outgoing = isOutgoing(itemKey);
  const { name } = splitSender(sender);
  const displayName = outgoing ? 'Sen' : (name || 'Mail');
  const initial = (displayName.match(/\p{L}/u)?.[0] ?? '?').toLocaleUpperCase('tr');

  if (!expanded) {
    const snippet = mailPreview(body) || (files.length ? `Ekler · ${files.length}` : 'Açıklama yok.');
    return (
      <Surface color={colors.surfaceContainer} shape={shape} onClick={onToggle} modifiers={[fillMaxWidth()]}>
        <Row modifiers={[padding(16, 12, 16, 12)]} horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
          <Box
            contentAlignment="center"
            modifiers={[size(36, 36), clip(shapes.Cookie9Sided), background(outgoing ? colors.secondaryContainer : colors.primaryContainer)]}>
            <Text color={outgoing ? colors.onSecondaryContainer : colors.onPrimaryContainer} style={{ typography: 'titleSmall', fontWeight: '700' }}>
              {initial}
            </Text>
          </Box>
          <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 2 }}>
            <Row horizontalArrangement={{ spacedBy: 6 }} verticalAlignment="center">
              <Text
                color={outgoing ? colors.primary : colors.onSurface}
                maxLines={1}
                overflow="ellipsis"
                modifiers={[weight(1)]}
                style={{ typography: 'titleSmall', fontWeight: '600' }}>
                {displayName}
              </Text>
              {files.length ? <Icon source={icons.attachment} size={15} tint={colors.onSurfaceVariant} /> : null}
              {when ? (
                <Text color={colors.outline} style={{ typography: 'labelSmall' }}>
                  {formatDate(when)}
                </Text>
              ) : null}
            </Row>
            <Text color={colors.onSurfaceVariant} maxLines={1} overflow="ellipsis" style={{ typography: 'bodySmall' }}>
              {snippet}
            </Text>
          </Column>
        </Row>
      </Surface>
    );
  }

  return (
    <Surface color={colors.surfaceContainerLowest ?? colors.surface} shape={shape} modifiers={[fillMaxWidth()]}>
      <Column modifiers={[fillMaxWidth()]}>
        {sender ? (
          <Surface
            color={colors.surfaceContainerLowest ?? colors.surface}
            onClick={collapsible ? onToggle : undefined}
            modifiers={[fillMaxWidth()]}>
            <Column modifiers={[padding(CARD_PADDING, 16, CARD_PADDING, 14)]}>
              <SenderRow sender={sender} when={when} outgoing={outgoing} />
            </Column>
          </Surface>
        ) : null}
        {sender ? <HorizontalDivider color={colors.outlineVariant} /> : null}
        <Column modifiers={[paddingAll(CARD_PADDING)]} verticalArrangement={{ spacedBy: 14 }}>
          {spamReasons?.length ? (
            <Notice tone="error">
              {`Bu mail şüpheli: ${spamReasons.join(' ')} Bağlantılarına tıklamadan önce 15 saniye beklet, şifre ya da kişisel bilgi girme.`}
            </Notice>
          ) : null}
          {loading ? (
            <LoadingIndicator modifiers={[paddingAll(16)]} />
          ) : unreadable ? (
            <Notice tone="error">
              Bu mail güvenli okuyucuda açılamadı: bozuk ya da zararlı olabilir. Gerekirse webmailde dikkatle bak.
            </Notice>
          ) : body ? (
            <MailBody body={body} spamReasons={spamReasons ?? undefined} />
          ) : (
            <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyLarge' }}>
              {files.some((f) => f.image) ? 'Bu mailde yazı yok, içerik görsellerde.' : 'Açıklama yok.'}
            </Text>
          )}
          {files.length ? (
            <>
              <HorizontalDivider color={colors.outlineVariant} />
              <Attachments connection={connection} files={files} embedded />
            </>
          ) : null}
        </Column>
      </Column>
    </Surface>
  );
}

function SenderRow({ sender, when, outgoing = false }: { sender: string; when: string | null; outgoing?: boolean }) {
  const colors = useMaterialColors();
  const { name, address } = splitSender(sender);
  const displayName = outgoing ? 'Sen' : name;
  const initial = (displayName.match(/\p{L}/u)?.[0] ?? '?').toLocaleUpperCase('tr');
  return (
    <Row horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center" modifiers={[fillMaxWidth()]}>
      <Box
        contentAlignment="center"
        modifiers={[size(40, 40), clip(shapes.Cookie9Sided), background(outgoing ? colors.secondaryContainer : colors.primaryContainer)]}>
        <Text color={outgoing ? colors.onSecondaryContainer : colors.onPrimaryContainer} style={{ typography: 'titleMedium', fontWeight: '700' }}>
          {initial}
        </Text>
      </Box>
      <Column modifiers={[weight(1)]}>
        <Text
          color={outgoing ? colors.primary : colors.onSurface}
          maxLines={1}
          overflow="ellipsis"
          style={{ typography: 'titleMedium', fontWeight: '600' }}>
          {displayName}
        </Text>
        {address && address !== displayName ? (
          <Text color={colors.onSurfaceVariant} maxLines={1} overflow="ellipsis" style={{ typography: 'bodySmall' }}>
            {address}
          </Text>
        ) : null}
      </Column>
      {when ? (
        <Text color={colors.outline} style={{ typography: 'labelSmall' }}>
          {formatDate(when)}
        </Text>
      ) : null}
    </Row>
  );
}

function WorkInfo({ detail, when, work }: { detail: ItemDetail | null; when: string | null; work: boolean }) {
  const colors = useMaterialColors();
  const who = detail ? detail.course || detail.sender : '';
  return (
    <Column verticalArrangement={{ spacedBy: 4 }}>
      {who ? (
        <Text color={colors.onSurfaceVariant} style={{ typography: 'titleSmall' }}>
          {who}
        </Text>
      ) : null}
      {detail?.dueAt ? (
        <Text color={colors.onSurfaceVariant} style={{ typography: 'bodyMedium', fontWeight: '600' }}>
          {`Son tarih: ${formatDate(detail.dueAt)} · ${timeLeft(detail.dueAt, Date.now())}`}
        </Text>
      ) : when ? (
        <Text color={colors.outline} style={{ typography: 'labelLarge' }}>
          {formatDate(when)}
        </Text>
      ) : null}
      {work && detail ? (
        <Text color={detail.submitted ? colors.primary : colors.error} style={{ typography: 'bodyMedium', fontWeight: '600' }}>
          {(detail.submitted ? 'Teslim edildi' : 'Henüz teslim edilmedi') + (detail.grade ? ` · Not: ${detail.grade}` : '')}
        </Text>
      ) : null}
    </Column>
  );
}

function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Images stay off until asked for, and come only as the server's sandbox re-drew them. Other files are listed. */
function Attachments({ connection, files, embedded = false }: { connection: Connection; files: Attachment[]; embedded?: boolean }) {
  const colors = useMaterialColors();
  const { width: windowWidth } = useWindowDimensions();
  const images = files.filter((f) => f.image);
  const others = files.filter((f) => !f.image);
  const [shown, setShown] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const width = windowWidth - SHEET_GUTTER * 2 - CARD_PADDING * 2;

  const show = async () => {
    setLoading(true);
    setError(null);
    const loaded: Record<string, string> = {};
    for (const file of images) {
      try {
        loaded[file.image!] = await loadMailImage(connection, file.image!);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : 'Görsel indirilemedi.');
      }
    }
    setShown(loaded);
    setLoading(false);
  };

  const content = (
    <Column modifiers={embedded ? [fillMaxWidth()] : [paddingAll(CARD_PADDING)]} verticalArrangement={{ spacedBy: 12 }}>
      <Text color={colors.onSurface} style={{ typography: 'titleSmall', fontWeight: '700' }}>
        {`Ekler · ${files.length}`}
      </Text>
      {images.length && !Object.keys(shown).length ? (
        <Surface color={colors.secondaryContainer} contentColor={colors.onSecondaryContainer} shape={rounded(18)}
          onClick={loading ? undefined : () => void show()} modifiers={[fillMaxWidth()]}>
          <Row modifiers={[paddingAll(14)]} horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
            {loading ? <LoadingIndicator modifiers={[size(24, 24)]} /> : <Icon source={icons.image} size={22} tint={colors.onSecondaryContainer} />}
            <Column modifiers={[weight(1)]}>
              <Text style={{ typography: 'titleSmall', fontWeight: '600' }}>{`Görselleri göster (${images.length})`}</Text>
              <Text color={colors.onSurfaceVariant} style={{ typography: 'bodySmall' }}>
                Sunucuda yalıtılmış olarak yeniden çizildi, gönderenin dosyası telefona gelmez.
              </Text>
            </Column>
          </Row>
        </Surface>
      ) : null}
      {images.map((file) =>
        shown[file.image!] ? (
          <Image key={file.image!} source={{ uri: shown[file.image!] }} contentScale="fit" contentDescription={file.name}
            modifiers={[fillMaxWidth(), height(Math.round((width * file.height) / Math.max(file.width, 1))), clip(Shapes.RoundedCorner(16))]} />
        ) : null,
      )}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {others.map((file, index) => (
        <Row key={index} horizontalArrangement={{ spacedBy: 12 }} verticalAlignment="center">
          <Icon source={icons.attachment} size={20} tint={colors.onSurfaceVariant} />
          <Text color={colors.onSurface} maxLines={1} overflow="ellipsis" modifiers={[weight(1)]} style={{ typography: 'bodyMedium' }}>
            {file.name || 'adsız dosya'}
          </Text>
          <Text color={colors.outline} style={{ typography: 'labelMedium' }}>
            {fileSize(file.size)}
          </Text>
        </Row>
      ))}
      {others.length ? (
        <Text color={colors.outline} style={{ typography: 'bodySmall' }}>
          Dosyalar güvenlik için uygulamada açılmaz. Gerekirse webmailden indir.
        </Text>
      ) : null}
    </Column>
  );

  if (embedded) return content;
  return (
    <Surface color={colors.surfaceContainerLowest ?? colors.surface} shape={rounded(24)} modifiers={[fillMaxWidth()]}>
      {content}
    </Surface>
  );
}
