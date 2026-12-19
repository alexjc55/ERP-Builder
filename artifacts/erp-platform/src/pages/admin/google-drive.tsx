import { Fragment, useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import {
  useGetGoogleDriveConnection,
  getGetGoogleDriveConnectionQueryKey,
  useUpdateGoogleDriveConnection,
  useStartGoogleDriveOauth,
  useCheckGoogleDriveConnection,
  useListGoogleDriveFolders,
  useCreateGoogleDriveFolder,
  useDeleteGoogleDriveFolder,
  useUpdateGoogleDriveFolder,
  type GoogleDriveConnectionInfo,
  type DriveFolder,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useT } from "@/lib/i18n";
import { type DriveNameSection } from "@/lib/driveNaming";
import { DriveNameTemplateEditor } from "@/components/DriveNameTemplateEditor";
import { DriveDisconnectDialog } from "@/components/DriveDisconnectDialog";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import {
  HardDrive,
  Check,
  X,
  Copy,
  ExternalLink,
  Loader2,
  Link2Off,
  RefreshCw,
  ArrowLeft,
  Folder,
  FolderPlus,
  Trash2,
  Plus,
  Type,
  FileSignature,
} from "lucide-react";

type KeyMode = "builtin" | "own";

/** Flatten managed Drive folders into a depth-ordered list for indented display. */
function flattenDriveFolders<T extends { id: number; parentId?: number | null }>(
  folders: T[],
): { folder: T; depth: number }[] {
  const byParent = new Map<number | null, T[]>();
  for (const f of folders) {
    const key = f.parentId ?? null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(f);
  }
  const out: { folder: T; depth: number }[] = [];
  const walk = (parent: number | null, depth: number) => {
    for (const f of byParent.get(parent) ?? []) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export default function GoogleDrivePage() {
  const t = useT();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();

  const { data, isLoading } = useGetGoogleDriveConnection({ query: { queryKey: getGetGoogleDriveConnectionQueryKey(), refetchInterval: 30000 } });
  const conn = data as GoogleDriveConnectionInfo | undefined;

  const [keyMode, setKeyMode] = useState<KeyMode>("own");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [disconnecting, setDisconnecting] = useState(false);

  // Sync local form from server state once loaded.
  useEffect(() => {
    if (!conn) return;
    setKeyMode(conn.keyMode);
    setClientId(conn.ownClientId ?? "");
  }, [conn?.keyMode, conn?.ownClientId]);

  // Surface the OAuth callback result (redirected back with ?drive=...).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const drive = params.get("drive");
    if (!drive) return;
    if (drive === "connected") {
      toast({ title: t("gdrive.connectedToast", "Google Drive подключён") });
    } else if (drive === "error") {
      toast({ title: t("gdrive.connectError", "Не удалось подключить Google Drive"), variant: "destructive" });
    } else if (drive === "account-mismatch") {
      toast({ title: t("gdrive.disconnectFlow.accountMismatch", "Выберите прежний Google-аккаунт. Сохранённые папки принадлежат другому подключению."), variant: "destructive" });
    } else if (drive === "folders-unavailable") {
      toast({ title: t("gdrive.disconnectFlow.unavailable", "Нет доступа к сохранённым папкам. Проверьте аккаунт и разрешения Google. Настройки сохранены; новая папка не создана."), variant: "destructive" });
    }
    params.delete("drive");
    const qs = params.toString();
    window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    queryClient.invalidateQueries({ queryKey: ["/api/google-drive/connection"] });
    queryClient.invalidateQueries({ queryKey: ["/api/google-drive/status"] });
  }, [toast, t, queryClient]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["/api/google-drive/connection"] });
    queryClient.invalidateQueries({ queryKey: ["/api/google-drive/status"] });
  };

  const updateMutation = useUpdateGoogleDriveConnection({
    mutation: {
      onSuccess: () => { toast({ title: t("gdrive.saved", "Настройки сохранены") }); setClientSecret(""); invalidate(); },
      onError: () => toast({ title: t("gdrive.saveError", "Ошибка сохранения настроек"), variant: "destructive" }),
    },
  });
  const startMutation = useStartGoogleDriveOauth({
    mutation: {
      onSuccess: (res) => {
        const url = (res as { authUrl?: string })?.authUrl;
        if (url) window.location.href = url;
      },
      onError: () => toast({ title: t("gdrive.startError", "Не удалось начать подключение"), variant: "destructive" }),
    },
  });
  const checkMutation = useCheckGoogleDriveConnection({
    mutation: {
      onSuccess: () => {
        toast({ title: t("gdrive.checkHealthy", "Соединение с Google Drive работает") });
        invalidate();
      },
      onError: (err) => {
        const reason = (err as { data?: { connection?: GoogleDriveConnectionInfo } }).data?.connection?.health.reason;
        toast({
          title: t("gdrive.checkFailed", "Проверка Google Drive завершилась ошибкой"),
          description: reason ? driveReasonLabel(reason, t) : t("gdrive.checkFailedHint", "Проверьте состояние подключения и при необходимости переподключите аккаунт."),
          variant: "destructive",
        });
        invalidate();
      },
    },
  });

  const saving = updateMutation.isPending;
  const builtinAvailable = conn?.builtinAvailable ?? false;
  const configured = conn?.configured ?? false;
  const redirectUri = conn?.redirectUri ?? "";

  const credsReady = useMemo(() => {
    if (keyMode === "builtin") return builtinAvailable;
    // own: stored creds OR a freshly filled form
    return Boolean(conn?.hasOwnCreds) || (clientId.trim() !== "" && clientSecret.trim() !== "");
  }, [keyMode, builtinAvailable, conn?.hasOwnCreds, clientId, clientSecret]);

  const saveConnection = () => {
    const payload: { keyMode: KeyMode; ownClientId?: string; ownClientSecret?: string } = { keyMode };
    if (keyMode === "own") {
      payload.ownClientId = clientId.trim();
      if (clientSecret.trim()) payload.ownClientSecret = clientSecret.trim();
    }
    updateMutation.mutate({ data: payload });
  };

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      toast({ title: t("gdrive.copied", "Скопировано") });
    } catch {
      toast({ title: t("gdrive.copyError", "Не удалось скопировать"), variant: "destructive" });
    }
  };

  return (
    <div className="p-6 space-y-5 max-w-3xl">
      <Button
        variant="ghost"
        size="sm"
        className="-ml-2 text-slate-500 hover:text-slate-800"
        onClick={() => setLocation("/admin/modules")}
      >
        <ArrowLeft className="w-4 h-4 mr-1.5" />
        {t("modules.backToList", "К списку модулей")}
      </Button>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
            <HardDrive className="w-6 h-6 text-blue-600" />
            {t("gdrive.title", "Google Drive")}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {t("gdrive.subtitle", "Подключите Google Drive для загрузки файлов в полях типа «файл»")}
          </p>
        </div>
        {!isLoading && (
          <Badge
            variant="secondary"
            className={
              conn?.health.state === "healthy"
                ? "bg-emerald-100 text-emerald-700"
                : conn?.health.state === "reauth_required"
                  ? "bg-red-100 text-red-700"
                  : conn?.health.state === "transient_error"
                    ? "bg-amber-100 text-amber-800"
                    : "bg-slate-100 text-slate-500"
            }
          >
            {conn?.health.state === "healthy" ? (
              <><Check className="w-3.5 h-3.5 mr-1" />{t("gdrive.healthHealthy", "Работает")}</>
            ) : conn?.health.state === "reauth_required" ? (
              <><X className="w-3.5 h-3.5 mr-1" />{t("gdrive.healthReauth", "Нужно переподключить")}</>
            ) : conn?.health.state === "transient_error" ? (
              <><X className="w-3.5 h-3.5 mr-1" />{t("gdrive.healthTransient", "Временная ошибка")}</>
            ) : (
              <><RefreshCw className="w-3.5 h-3.5 mr-1" />{t("gdrive.healthUnknown", "Не проверено")}</>
            )}
          </Badge>
        )}
      </div>

      {isLoading ? (
        <Card className="border-slate-200 shadow-sm"><CardContent className="p-6 space-y-3">
          <Skeleton className="h-5 w-1/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-2/3" />
        </CardContent></Card>
      ) : (
        <>
          {/* Status card */}
          <Card className="border-slate-200 shadow-sm">
            <CardHeader><CardTitle className="text-base">{t("gdrive.statusTitle", "Состояние подключения")}</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <Row label={t("gdrive.account", "Аккаунт")} value={conn?.accountEmail || "—"} />
              <Row label={t("gdrive.folder", "Папка загрузок")} value={conn?.folderName || "—"} />
              <Row
                label={t("gdrive.mode", "Режим ключей")}
                value={conn?.keyMode === "builtin" ? t("gdrive.modeBuiltin", "Встроенные") : t("gdrive.modeOwn", "Собственные")}
              />
              <Row label={t("gdrive.healthState", "Проверка")} value={driveHealthLabel(conn?.health.state, t)} />
              <Row label={t("gdrive.lastChecked", "Последняя проверка")} value={formatHealthDate(conn?.health.lastCheckedAt)} />
              <Row label={t("gdrive.lastSuccess", "Последний успех")} value={formatHealthDate(conn?.health.lastSuccessAt)} />
              {conn?.monitor?.connectedAt && <Row label={t("gdrive.monitor.connectedAt", "Последняя авторизация")} value={formatHealthDate(conn.monitor.connectedAt)} />}
              {conn?.monitor?.firstFailureAt && <Row label={t("gdrive.monitor.firstFailure", "Начало текущего сбоя")} value={formatHealthDate(conn.monitor.firstFailureAt)} />}
              {configured && <Row label={t("gdrive.monitor.next", "Следующая автопроверка")} value={conn?.health.state === "reauth_required" ? t("gdrive.monitor.paused", "Нужно действие администратора") : formatHealthDate(conn?.monitor?.nextCheckAt)} />}
              {conn?.health.reason && <div role="status" className="rounded-md bg-amber-50 p-3 text-amber-950 break-words">
                <code dir="ltr" className="block text-xs mb-1">{conn.health.reason}</code>
                {driveReasonLabel(conn.health.reason, t)}
              </div>}
              {configured && conn?.folderConfigured && <p className="text-xs text-slate-600">{t("gdrive.monitor.keep", "Для восстановления выберите прежний аккаунт. ERP проверит доступ к папкам и сохранит привязки. Отключать Диск не нужно.")}</p>}
              {configured ? (
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button variant="outline" size="sm" onClick={() => checkMutation.mutate()} disabled={checkMutation.isPending}>
                    {checkMutation.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <Check className="w-4 h-4 mr-1.5" />}
                    {t("gdrive.check", "Проверить соединение")}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => startMutation.mutate()} disabled={startMutation.isPending}>
                    {startMutation.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <RefreshCw className="w-4 h-4 mr-1.5" />}
                    {t("gdrive.reconnect", "Переподключить")}
                  </Button>
                  <Button variant="outline" size="sm" className="text-red-600 hover:text-red-700" onClick={() => setDisconnecting(true)}>
                    <Link2Off className="w-4 h-4 mr-1.5" />
                    {t("gdrive.disconnect", "Отключить")}
                  </Button>
                </div>
              ) : (
                <div className="pt-2">
                  <Button size="sm" onClick={() => startMutation.mutate()} disabled={!credsReady || startMutation.isPending}>
                    {startMutation.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <HardDrive className="w-4 h-4 mr-1.5" />}
                    {t("gdrive.connect", "Подключить Google Drive")}
                  </Button>
                  {conn?.folderConfigured && (
                    <Button variant="outline" size="sm" className="ms-2" onClick={() => setDisconnecting(true)}>
                      {t("gdrive.disconnectFlow.manageRetained", "Сохранённые папки: сохранить или удалить")}
                    </Button>
                  )}
                  {!credsReady && (
                    <p className="text-xs text-slate-400 mt-1.5">
                      {keyMode === "own"
                        ? t("gdrive.needCreds", "Сначала сохраните Client ID и Client Secret ниже")
                        : t("gdrive.builtinUnavailable", "Встроенные ключи недоступны — переключитесь на собственные")}
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          {configured && <Card className="border-slate-200 shadow-sm">
            <CardHeader><CardTitle className="text-base">{t("gdrive.monitor.history", "Журнал подключения")}</CardTitle></CardHeader>
            <CardContent className="text-sm">
              {!conn?.monitor?.history?.length ? <p className="text-slate-500">{t("gdrive.monitor.empty", "Пока нет событий. Нажмите «Проверить соединение».")}</p> :
                <ol className="max-h-72 overflow-y-auto divide-y" tabIndex={0}>
                  {conn.monitor.history.map((event, index) => <li key={`${event.at}-${index}`} className="py-2 grid gap-1 sm:grid-cols-[11rem_10rem_1fr]">
                    <time className="text-slate-500" dateTime={event.at}>{formatHealthDate(event.at)}</time>
                    <span>{t(`gdrive.monitor.${event.source}`, sourceLabels[event.source])}</span>
                    <div className={event.state === 'healthy' ? 'text-emerald-700' : 'text-amber-800 break-words'}>
                      {event.reason ? <><code dir="ltr" className="text-xs">{event.reason}</code><div>{driveReasonLabel(event.reason, t)}</div></> : driveHealthLabel(event.state, t)}
                    </div>
                  </li>)}
                </ol>}
            </CardContent>
          </Card>}
          {configured && <FolderManager t={t} />}

          {/* Key mode + own creds */}
          <Card className="border-slate-200 shadow-sm">
            <CardHeader><CardTitle className="text-base">{t("gdrive.credsTitle", "Ключи OAuth")}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <ModeButton active={keyMode === "builtin"} disabled={!builtinAvailable} onClick={() => setKeyMode("builtin")}>
                  {t("gdrive.modeBuiltin", "Встроенные")}
                  {!builtinAvailable && <span className="ml-1 text-xs opacity-70">({t("gdrive.unavailable", "недоступно")})</span>}
                </ModeButton>
                <ModeButton active={keyMode === "own"} onClick={() => setKeyMode("own")}>
                  {t("gdrive.modeOwn", "Собственные")}
                </ModeButton>
              </div>

              {keyMode === "own" ? (
                <div className="space-y-4">
                  <WizardSteps t={t} redirectUri={redirectUri} onCopy={copyRedirect} />
                  <div className="space-y-1.5">
                    <Label>{t("gdrive.clientId", "Client ID")}</Label>
                    <Input value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder="xxxxxxxx.apps.googleusercontent.com" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>{t("gdrive.clientSecret", "Client Secret")}</Label>
                    <Input
                      type="password"
                      value={clientSecret}
                      onChange={(e) => setClientSecret(e.target.value)}
                      placeholder={conn?.hasOwnCreds ? t("gdrive.secretStored", "•••••• (сохранён, оставьте пустым чтобы не менять)") : ""}
                    />
                  </div>
                  <Button onClick={saveConnection} disabled={saving}>
                    {saving && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                    {t("gdrive.save", "Сохранить ключи")}
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-sm text-slate-500">
                    {builtinAvailable
                      ? t("gdrive.builtinReady", "Используются встроенные ключи платформы. Нажмите «Сохранить», затем подключите Google Drive.")
                      : t("gdrive.builtinMissing", "Встроенные ключи не настроены в этой установке. Выберите режим «Собственные».")}
                  </p>
                  <Button onClick={saveConnection} disabled={saving || !builtinAvailable}>
                    {saving && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
                    {t("gdrive.save", "Сохранить")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      )}

      <DriveDisconnectDialog open={disconnecting} onOpenChange={setDisconnecting} />
    </div>
  );
}

function FolderManager({ t }: { t: (key: string, fallback: string) => string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: folders = [], isLoading } = useListGoogleDriveFolders();
  const createMutation = useCreateGoogleDriveFolder();
  const deleteMutation = useDeleteGoogleDriveFolder();
  const [name, setName] = useState("");
  const [deleteId, setDeleteId] = useState<number | null>(null);
  const [addingParentId, setAddingParentId] = useState<number | null>(null);
  const [subName, setSubName] = useState("");
  const [templateFolder, setTemplateFolder] = useState<DriveFolder | null>(null);

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["/api/google-drive/folders"] });

  const addFolder = (parentId: number | null, value: string, onDone: () => void) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    createMutation.mutate(
      { data: { name: trimmed, ...(parentId != null ? { parentId } : {}) } },
      {
        onSuccess: () => {
          onDone();
          invalidate();
          toast({ title: t("gdrive.folderCreated", "Папка создана") });
        },
        onError: () =>
          toast({ title: t("gdrive.folderCreateError", "Не удалось создать папку"), variant: "destructive" }),
      },
    );
  };

  const removeFolder = (id: number) => {
    deleteMutation.mutate(
      { id },
      {
        onSuccess: () => {
          setDeleteId(null);
          invalidate();
          toast({ title: t("gdrive.folderDeleted", "Папка удалена из списка") });
        },
        onError: () => {
          setDeleteId(null);
          toast({ title: t("gdrive.folderDeleteError", "Не удалось удалить папку"), variant: "destructive" });
        },
      },
    );
  };

  return (
    <Card className="border-slate-200 shadow-sm">
      <CardHeader>
        <CardTitle className="text-base">{t("gdrive.foldersTitle", "Папки загрузок")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-slate-500">
          {t(
            "gdrive.foldersHint",
            "Создавайте папки в Google Drive, между которыми распределяются загрузки. Каждое поле-файл можно привязать к своей папке. Удаление убирает папку из списка, но сама папка в Google Drive остаётся.",
          )}
        </p>
        <div className="flex gap-2">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") addFolder(null, name, () => setName("")); }}
            placeholder={t("gdrive.folderNamePlaceholder", "Название новой папки")}
          />
          <Button onClick={() => addFolder(null, name, () => setName(""))} disabled={!name.trim() || createMutation.isPending}>
            {createMutation.isPending ? <Loader2 className="w-4 h-4 mr-1.5 animate-spin" /> : <FolderPlus className="w-4 h-4 mr-1.5" />}
            {t("gdrive.folderAdd", "Создать")}
          </Button>
        </div>
        {isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : folders.length === 0 ? (
          <p className="text-sm text-slate-400">{t("gdrive.noFolders", "Папок пока нет.")}</p>
        ) : (
          <div className="space-y-1.5">
            {flattenDriveFolders(folders).map(({ folder: f, depth }) => (
              <Fragment key={f.id}>
                <div
                  className="flex items-center justify-between gap-3 rounded-md border border-slate-100 px-3 py-2"
                  style={{ marginLeft: depth * 20 }}
                >
                  <span className="flex items-center gap-2 text-sm text-slate-700 truncate">
                    <Folder className="w-4 h-4 text-slate-400 shrink-0" />
                    <span className="truncate">{f.name}</span>
                    {f.isDefault && (
                      <Badge className="bg-blue-100 text-blue-700 hover:bg-blue-100">
                        {t("gdrive.folderDefault", "По умолчанию")}
                      </Badge>
                    )}
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    <Button
                      variant="ghost"
                      size="sm"
                      className={(f.nameTemplateJson?.length ?? 0) > 0 ? "text-blue-600 hover:text-blue-700" : "text-slate-500 hover:text-slate-700"}
                      title={t("gdrive.nameTemplate", "Формирование имени файла")}
                      onClick={() => setTemplateFolder(f)}
                    >
                      <FileSignature className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-slate-500 hover:text-slate-700"
                      title={t("gdrive.subfolderAdd", "Создать подпапку")}
                      onClick={() => {
                        setAddingParentId(addingParentId === f.id ? null : f.id);
                        setSubName("");
                      }}
                    >
                      <FolderPlus className="w-4 h-4" />
                    </Button>
                    {!f.isDefault && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => setDeleteId(f.id)}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    )}
                  </span>
                </div>
                {addingParentId === f.id && (
                  <div className="flex gap-2" style={{ marginLeft: (depth + 1) * 20 }}>
                    <Input
                      autoFocus
                      value={subName}
                      onChange={(e) => setSubName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") addFolder(f.id, subName, () => { setAddingParentId(null); setSubName(""); });
                        if (e.key === "Escape") setAddingParentId(null);
                      }}
                      placeholder={t("gdrive.subfolderPlaceholder", "Название подпапки")}
                    />
                    <Button
                      onClick={() => addFolder(f.id, subName, () => { setAddingParentId(null); setSubName(""); })}
                      disabled={!subName.trim() || createMutation.isPending}
                    >
                      {t("gdrive.folderAdd", "Создать")}
                    </Button>
                    <Button variant="ghost" onClick={() => setAddingParentId(null)}>
                      {t("common.cancel", "Отмена")}
                    </Button>
                  </div>
                )}
              </Fragment>
            ))}
          </div>
        )}
      </CardContent>

      <AlertDialog open={deleteId !== null} onOpenChange={(o) => !o && setDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("gdrive.folderDeleteTitle", "Удалить папку из списка?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "gdrive.folderDeleteConfirm",
                "Папка и все её подпапки перестанут быть доступными для новых загрузок. Сами папки и файлы в Google Drive не удаляются. Поля, привязанные к ним, начнут использовать папку по умолчанию.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => deleteId && removeFolder(deleteId)}
            >
              {t("gdrive.folderDeleteAction", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {templateFolder && (
        <FolderNameTemplateDialog
          folder={templateFolder}
          onClose={() => setTemplateFolder(null)}
          onSaved={() => { setTemplateFolder(null); invalidate(); }}
          t={t}
        />
      )}
    </Card>
  );
}

/**
 * Per-folder file-name template editor. When enabled, uploads into the folder are
 * renamed from the sections (fixed text / record field value / random hash),
 * joined with "_", keeping the original extension.
 */
function FolderNameTemplateDialog({
  folder,
  onClose,
  onSaved,
  t,
}: {
  folder: DriveFolder;
  onClose: () => void;
  onSaved: () => void;
  t: (key: string, fallback: string) => string;
}) {
  const { toast } = useToast();
  const updateMutation = useUpdateGoogleDriveFolder();
  const initial = (folder.nameTemplateJson ?? []) as DriveNameSection[];
  const [enabled, setEnabled] = useState(initial.length > 0);
  const [sections, setSections] = useState<DriveNameSection[]>(initial.length > 0 ? initial : []);

  const save = () => {
    const cleaned = enabled
      ? sections.filter((s) => (s.kind === "text" ? Boolean(s.text?.trim()) : s.kind === "field" ? Boolean(s.fieldKey) : true))
      : [];
    updateMutation.mutate(
      { id: folder.id, data: { nameTemplateJson: cleaned.length > 0 ? cleaned : null } },
      {
        onSuccess: () => {
          toast({ title: t("gdrive.tplSaved", "Настройки имени файла сохранены") });
          onSaved();
        },
        onError: () => toast({ title: t("gdrive.tplSaveError", "Не удалось сохранить настройки"), variant: "destructive" }),
      },
    );
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileSignature className="w-4 h-4 text-blue-600" />
            {t("gdrive.tplTitle", "Имя файла")} — {folder.name}
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-2">
            <Switch checked={enabled} onCheckedChange={setEnabled} />
            <span className="text-sm text-slate-700">{t("gdrive.tplEnable", "Формировать имя файла из секций")}</span>
          </div>
          {!enabled ? (
            <p className="text-sm text-slate-500">
              {t("gdrive.tplDisabledHint", "Файлы загружаются с исходным именем без изменений.")}
            </p>
          ) : (
            <>
              <p className="text-sm text-slate-500">
                {t(
                  "gdrive.tplHint",
                  "Секции склеиваются через «_», расширение файла сохраняется. Значения полей берутся из записи, в которую загружается файл.",
                )}
              </p>
              <DriveNameTemplateEditor sections={sections} onChange={setSections} t={t} />
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{t("common.cancel", "Отмена")}</Button>
          <Button className="bg-blue-600 hover:bg-blue-700" onClick={save} disabled={updateMutation.isPending}>
            {updateMutation.isPending && <Loader2 className="w-4 h-4 mr-1.5 animate-spin" />}
            {t("common.save", "Сохранить")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 py-1 border-b border-slate-50 last:border-0">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-700 font-medium break-words text-end max-w-[60%]">{value}</span>
    </div>
  );
}

function formatHealthDate(value?: string): string {
  return value ? new Date(value).toLocaleString() : "—";
}

function driveHealthLabel(state: string | undefined, t: (key: string, fallback: string) => string): string {
  if (state === "healthy") return t("gdrive.healthHealthy", "Работает");
  if (state === "reauth_required") return t("gdrive.healthReauth", "Нужно переподключить");
  if (state === "transient_error") return t("gdrive.healthTransient", "Временная ошибка");
  return t("gdrive.healthUnknown", "Не проверено");
}

const sourceLabels = {"manual": "Ручная проверка", "automatic": "Автопроверка", "refresh": "Обновление доступа", "upload": "Загрузка файла", "connect": "Авторизация"};

function driveReasonLabel(reason: string, t: (key: string, fallback: string) => string): string {
  const labels: Record<string, [string, string]> = {
    invalid_grant: ["gdrive.monitor.invalid_grant", "Google отклонил разрешение: оно могло истечь или быть отозвано. Переподключите прежний аккаунт."],
    invalid_client: ["gdrive.monitor.invalid_client", "Google не принял данные OAuth-клиента. Проверьте Client ID и Client Secret."],
    unauthorized_client: ["gdrive.monitor.unauthorized_client", "Этому OAuth-клиенту не разрешена операция. Проверьте тип клиента."],
    admin_policy_enforced: ["gdrive.monitor.admin_policy_enforced", "Доступ запрещён политикой Google Workspace. Обратитесь к администратору."],
    decryption_failed: ["gdrive.monitor.decryption_failed", "Не удалось расшифровать данные подключения. Проверьте, не менялся ли SESSION_SECRET на сервере."],
    invalid_scope: ["gdrive.monitor.invalid_scope", "Google не принял запрошенные права доступа. Проверьте настройки приложения."],
    oauth_refresh_rejected: ["gdrive.reasonOauthRejected", "Google отклонил обновление доступа"],
    credentials_not_configured: ["gdrive.reasonCredentials", "OAuth-ключи не настроены"],
    token_not_configured: ["gdrive.reasonToken", "Подключение не завершено"],
    provider_auth_rejected: ["gdrive.reasonAuthRejected", "Google отклонил авторизацию"],
    provider_rate_limited: ["gdrive.reasonRateLimited", "Google временно ограничил запросы"],
    provider_unavailable: ["gdrive.reasonUnavailable", "Google Drive временно недоступен"],
    provider_request_rejected: ["gdrive.reasonRequestRejected", "Google отклонил запрос"],
    network_error: ["gdrive.reasonNetwork", "Сетевая ошибка"],
  };
  const label = labels[reason] ?? ["gdrive.reasonUnknown", "Ошибка подключения"];
  return t(label[0], label[1]);
}

function ModeButton({ active, disabled, onClick, children }: { active: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={
        "px-3 py-1.5 rounded-md text-sm border transition-colors " +
        (active
          ? "bg-blue-600 text-white border-blue-600"
          : disabled
            ? "bg-slate-50 text-slate-300 border-slate-200 cursor-not-allowed"
            : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50")
      }
    >
      {children}
    </button>
  );
}

function WizardSteps({ t, redirectUri, onCopy }: { t: ReturnType<typeof useT>; redirectUri: string; onCopy: () => void }) {
  return (
    <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-4 space-y-2.5 text-sm">
      <div className="font-medium text-slate-700">{t("gdrive.wizardTitle", "Как получить ключи (бесплатный аккаунт Gmail)")}</div>
      <ol className="list-decimal list-inside space-y-1.5 text-slate-600">
        <li>
          {t("gdrive.step1", "Откройте")}{" "}
          <a className="text-blue-600 hover:underline inline-flex items-center gap-0.5" href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noreferrer">
            Google Cloud Console <ExternalLink className="w-3 h-3" />
          </a>{" "}
          {t("gdrive.step1b", "и создайте проект.")}
        </li>
        <li>
          {t("gdrive.step2", "Включите")}{" "}
          <a className="text-blue-600 hover:underline inline-flex items-center gap-0.5" href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noreferrer">
            Google Drive API <ExternalLink className="w-3 h-3" />
          </a>.
        </li>
        <li>
          {t("gdrive.step3", "В разделе")}{" "}
          <a className="text-blue-600 hover:underline inline-flex items-center gap-0.5" href="https://console.cloud.google.com/apis/credentials/consent" target="_blank" rel="noreferrer">
            OAuth consent screen <ExternalLink className="w-3 h-3" />
          </a>{" "}
          {t("gdrive.step3b", "выберите «External», добавьте себя в Test users.")}
        </li>
        <li>
          {t("gdrive.step4", "В разделе")}{" "}
          <a className="text-blue-600 hover:underline inline-flex items-center gap-0.5" href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer">
            Credentials <ExternalLink className="w-3 h-3" />
          </a>{" "}
          {t("gdrive.step4b", "создайте «OAuth client ID» → тип «Web application».")}
        </li>
        <li>
          {t("gdrive.step5", "Добавьте этот Redirect URI:")}
          <div className="flex items-center gap-2 mt-1">
            <code className="flex-1 text-xs bg-white border border-slate-200 rounded px-2 py-1 font-mono break-all">{redirectUri || "—"}</code>
            <Button type="button" variant="outline" size="sm" onClick={onCopy} disabled={!redirectUri}>
              <Copy className="w-3.5 h-3.5" />
            </Button>
          </div>
        </li>
        <li>{t("gdrive.step6", "Скопируйте Client ID и Client Secret в поля ниже и сохраните.")}</li>
      </ol>
    </div>
  );
}
