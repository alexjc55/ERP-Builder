import { useMemo, useState, useRef, useEffect } from "react";
import { useParams, useLocation } from "wouter";
import {
  useListEntityStatuses,
  useCreateEntityStatus,
  useUpdateStatus,
  useDeleteStatus,
  useReorderStatuses,
  useListEntities,
  useUpdateEntity,
  queryEntityRecords,
  getGetMeQueryKey,
  getListTagsQueryKey,
  useListTags,
  type Status,
  type Entity,
  type MultilingualText,
  type Tag,
  type StatusDocumentRequirement,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ColorPickerControl } from "@/components/ColorPickerControl";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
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
import { Skeleton } from "@/components/ui/skeleton";
import { MultilingualInput } from "@/components/MultilingualInput";
import { StatusDocumentRequirementsEditor } from "@/components/StatusDocumentRequirementsEditor";
import { StatusRequiredFieldsEditor } from "@/components/StatusRequiredFieldsEditor";
import { useToast } from "@/hooks/use-toast";
import { useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, Loader2, ArrowLeft, CircleDot, Star, Flag, Archive, Lock, ChevronUp, ChevronDown, AlertTriangle, EyeOff, Tags as TagsIcon } from "lucide-react";
import { useML, useT } from "@/lib/i18n";
import { slugifyKey, uniqueKey } from "@/lib/keys";

type MLValue = { ru?: string; en?: string; he?: string };

const PRESET_COLORS = [
  "#6b7280",
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#ef4444",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
];

export default function EntityStatusesPage() {
  const ml = useML();
  const t = useT();
  const params = useParams();
  const entityId = Number(params.entityId);
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingStatus, setEditingStatus] = useState<Status | null>(null);
  const [deleteStatus, setDeleteStatus] = useState<Status | null>(null);
  const [tagFilter, setTagFilter] = useState<number | null>(null);

  const [statusKey, setStatusKey] = useState("");
  const [nameJson, setNameJson] = useState<MLValue>({});
  const [color, setColor] = useState(PRESET_COLORS[0]);
  const [isDefault, setIsDefault] = useState(false);
  const [isFinal, setIsFinal] = useState(false);
  const [isArchiveTrigger, setIsArchiveTrigger] = useState(false);
  const [archiveAfterDays, setArchiveAfterDays] = useState(0);
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [hideByDefault, setHideByDefault] = useState(false);
  const [locksRecord, setLocksRecord] = useState(false);
  const [requiredDocuments, setRequiredDocuments] = useState<StatusDocumentRequirement[]>([]);
  const [requiredFields, setRequiredFields] = useState<string[]>([]);
  const [tagIds, setTagIds] = useState<number[]>([]);
  const [showTags, setShowTags] = useState(true);
  const [primaryTagId, setPrimaryTagId] = useState<number | null>(null);

  const { data: entities = [] } = useListEntities();
  const entity = entities.find((e: Entity) => e.id === entityId);

  const { data: statuses = [], isLoading } = useListEntityStatuses(entityId);
  const { data: tags = [], isError: isTagsError } = useListTags({
    query: { queryKey: getListTagsQueryKey() },
  });
  const statusTags = useMemo(
    () => tags.filter((tag: Tag) => tag.applicableTo.includes("statuses")),
    [tags],
  );

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}/statuses`] });

  const createMutation = useCreateEntityStatus({
    mutation: {
      onSuccess: () => {
        toast({ title: t("statuses.created", "Статус создан") });
        setDialogOpen(false);
        invalidate();
        // Tag assignments can change the concrete hidden status ids returned
        // by /auth/me. Refresh the current session permissions immediately.
        void queryClient.refetchQueries({ queryKey: getGetMeQueryKey(), type: "active" });
      },
      onError: (err) => toast({ title: t("statuses.createError", "Ошибка создания статуса"), description: extractError(err), variant: "destructive" }),
    },
  });

  const updateMutation = useUpdateStatus({
    mutation: {
      onSuccess: () => {
        toast({ title: t("statuses.updated", "Статус обновлён") });
        setDialogOpen(false);
        invalidate();
        void queryClient.refetchQueries({ queryKey: getGetMeQueryKey(), type: "active" });
      },
      onError: (err) => toast({ title: t("statuses.updateError", "Ошибка обновления"), description: extractError(err), variant: "destructive" }),
    },
  });

  const deleteMutation = useDeleteStatus({
    mutation: {
      onSuccess: () => { toast({ title: t("statuses.deleted", "Статус удалён") }); setDeleteStatus(null); invalidate(); },
      onError: () => toast({ title: t("statuses.deleteError", "Ошибка удаления статуса"), variant: "destructive" }),
    },
  });

  const reorderMutation = useReorderStatuses({
    mutation: {
      onSuccess: () => invalidate(),
      onError: () => toast({ title: t("statuses.reorderError", "Ошибка изменения порядка"), variant: "destructive" }),
    },
  });

  const updateEntityMutation = useUpdateEntity({
    mutation: {
      onSuccess: () => {
        queryClient.invalidateQueries({ queryKey: ["/api/entities"] });
        queryClient.invalidateQueries({ queryKey: [`/api/entities/${entityId}`] });
      },
      onError: (err) => toast({ title: t("statuses.updateError", "Ошибка обновления"), description: extractError(err), variant: "destructive" }),
    },
  });

  const allowNoStatus = entity?.allowNoStatus ?? true;
  const [checkingNoStatus, setCheckingNoStatus] = useState(false);
  const [confirmNoStatus, setConfirmNoStatus] = useState<number | null>(null);
  const checkGeneration = useRef(0);
  useEffect(() => {
    setCheckingNoStatus(false);
    setConfirmNoStatus(null);
    return () => { checkGeneration.current++; };
  }, [entityId]);
  const toggleAllowNoStatus = async (checked: boolean) => {
    if (!entity) return;
    if (checked) {
      updateEntityMutation.mutate({ id: entityId, data: { allowNoStatus: true } });
      return;
    }
    const generation = ++checkGeneration.current;
    setCheckingNoStatus(true);
    try {
      // Reuse the full record-read boundary, never an administrator-wide count.
      const result = await queryEntityRecords(entityId, { statusIsNull: true, pageSize: 1, page: 1 });
      if (generation !== checkGeneration.current) return;
      if (result.total > 0) setConfirmNoStatus(entityId);
      else updateEntityMutation.mutate({ id: entityId, data: { allowNoStatus: false } });
    } catch {
      if (generation === checkGeneration.current)
        toast({ title: t("statuses.noStatusCheckError", "Не удалось проверить записи. Настройка не изменена."), variant: "destructive" });
    } finally {
      if (generation === checkGeneration.current) setCheckingNoStatus(false);
    }
  };

  const move = (list: Status[], index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= list.length) return;
    const a = list[index];
    const b = list[target];
    reorderMutation.mutate({
      data: {
        entityId,
        items: [
          { id: a.id, sortOrder: b.sortOrder },
          { id: b.id, sortOrder: a.sortOrder },
        ],
      },
    });
  };

  const openCreate = () => {
    setEditingStatus(null);
    setStatusKey("");
    setNameJson({});
    setColor(PRESET_COLORS[0]);
    setIsDefault(statuses.length === 0);
    setIsFinal(false);
    setIsArchiveTrigger(false);
    setArchiveAfterDays(0);
    setSortOrder(statuses.length + 1);
    setIsActive(true);
    setHideByDefault(false);
    setLocksRecord(false);
    setTagIds([]);
    setShowTags(true);
    setPrimaryTagId(null);
    setRequiredDocuments([]);
    setRequiredFields([]);
    setDialogOpen(true);
  };

  const openEdit = (status: Status) => {
    setEditingStatus(status);
    const n = status.nameJson;
    setStatusKey(status.statusKey);
    setNameJson(typeof n === "object" && n ? { ru: n.ru, en: n.en, he: n.he } : {});
    setColor(status.color);
    setIsDefault(status.isDefault);
    setIsFinal(status.isFinal);
    setIsArchiveTrigger(status.isArchiveTrigger);
    setArchiveAfterDays(status.archiveAfterDays);
    setSortOrder(status.sortOrder);
    setIsActive(status.isActive);
    setHideByDefault(status.hideByDefault ?? false);
    setLocksRecord(status.locksRecord ?? false);
    setTagIds(status.tagIds);
    setShowTags(status.showTags ?? true);
    setPrimaryTagId(status.primaryTagId ?? null);
    setRequiredDocuments(status.requiredDocumentsJson ?? []);
    setRequiredFields(status.requiredFieldKeysJson ?? []);
    setDialogOpen(true);
  };

  const handleSubmit = () => {
    if (color && !/^#[0-9a-f]{6}$/i.test(color)) return;
    const existingKeys = new Set(
      statuses.filter((s: Status) => s.id !== editingStatus?.id).map((s: Status) => s.statusKey),
    );
    const nameForKey = (nameJson.en || nameJson.ru || nameJson.he || "").toString();
    const resolvedKey = statusKey.trim() || uniqueKey(slugifyKey(nameForKey) || "status", existingKeys);
    const payload = {
      statusKey: resolvedKey,
      nameJson: nameJson as MultilingualText,
      color: color || PRESET_COLORS[0],
      isDefault,
      isFinal,
      isArchiveTrigger,
      archiveAfterDays: isArchiveTrigger ? Math.max(0, archiveAfterDays) : 0,
      sortOrder,
      isActive,
      hideByDefault,
      locksRecord,
      requiredDocumentsJson: requiredDocuments.filter(r => r.typeId.trim() && r.fieldKeys.length),
      requiredFieldKeysJson: requiredFields,
      tagIds: [...new Set(tagIds)],
      showTags,
      primaryTagId: primaryTagId != null && tagIds.includes(primaryTagId) ? primaryTagId : null,
    };
    if (editingStatus) {
      updateMutation.mutate({ id: editingStatus.id, data: payload });
    } else {
      createMutation.mutate({ entityId, data: payload });
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;
  const sorted = [...statuses]
    .filter((status: Status) => tagFilter == null || status.tagIds.includes(tagFilter))
    .sort((a: Status, b: Status) => a.sortOrder - b.sortOrder);
  const tagById = new Map(statusTags.map((tag) => [tag.id, tag]));
  const allStatusesCount = statuses.length;

  return (
    <div className="p-6 space-y-6">
      <AlertDialog open={confirmNoStatus === entityId} onOpenChange={open => { if (!open) setConfirmNoStatus(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("statuses.noStatusWarningTitle", "Скрыть записи без статуса в канбане?")}</AlertDialogTitle>
            <AlertDialogDescription>{t("statuses.noStatusWarning", "Есть доступные вам записи без статуса. Они останутся в таблице, но не будут отображаться в канбане. Записи не удаляются, их статусы не изменяются.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => updateEntityMutation.mutate({ id: entityId, data: { allowNoStatus: false } })}>
              {t("statuses.disableNoStatus", "Отключить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div>
        <button
          onClick={() => { if (window.history.length > 1) window.history.back(); else navigate("/admin/entities"); }}
          className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-slate-700 mb-3"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          {t("statuses.backToEntities", "К списку сущностей")}
        </button>
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
              <CircleDot className="w-6 h-6 text-blue-600" />
              {`${t("statuses.title", "Статусы")}${entity ? `: ${ml(entity.nameJson)}` : ""}`}
            </h1>
            <p className="text-sm text-slate-500 mt-0.5">
              {t("statuses.subtitle", "Жизненный цикл записей сущности")}{entity ? <> <code className="text-xs">{entity.entityKey}</code></> : null}
            </p>
          </div>
          <Button onClick={openCreate} className="bg-blue-600 hover:bg-blue-700 gap-2">
            <Plus className="w-4 h-4" />
            {t("statuses.add", "Добавить статус")}
          </Button>
        </div>
      </div>

      <Card className="border-slate-200 shadow-sm">
        <CardContent className="p-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <Label htmlFor="allow-no-status" className="text-sm font-medium text-slate-700">
                {t("statuses.allowNoStatus", "Разрешить вариант «Без статуса»")}
              </Label>
              <p className="text-xs text-slate-400 mt-0.5">
                {t("statuses.allowNoStatusHint", "Если выключено, вариант «Без статуса» не будет показываться при выборе статуса записи.")}
              </p>
            </div>
            <Switch
              id="allow-no-status"
              checked={allowNoStatus}
              onCheckedChange={toggleAllowNoStatus}
              disabled={!entity || updateEntityMutation.isPending || checkingNoStatus}
            />
          </div>
        </CardContent>
      </Card>

      {statusTags.length > 0 && (
        <Card className="border-slate-200 shadow-sm">
          <CardContent className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-slate-600 inline-flex items-center gap-1.5 me-1">
                <TagsIcon className="w-4 h-4 text-slate-400" />
                {t("statuses.filterByTag", "Фильтр по тегу")}
              </span>
              <Button
                type="button"
                variant={tagFilter == null ? "default" : "outline"}
                size="sm"
                className={tagFilter == null ? "bg-slate-700 hover:bg-slate-800" : ""}
                onClick={() => setTagFilter(null)}
              >
                {t("statuses.allTags", "Все")}
              </Button>
              {statusTags.map((tag) => (
                <Button
                  key={tag.id}
                  type="button"
                  variant={tagFilter === tag.id ? "default" : "outline"}
                  size="sm"
                  className={tagFilter === tag.id ? "bg-slate-700 hover:bg-slate-800" : ""}
                  onClick={() => setTagFilter(tagFilter === tag.id ? null : tag.id)}
                >
                  <span className="w-2 h-2 rounded-full me-1.5" style={{ backgroundColor: tag.color }} />
                  {ml(tag.nameJson)}
                </Button>
              ))}
              {tagFilter != null && (
                <span className="text-xs text-slate-400">
                  {sorted.length} / {allStatusesCount}
                </span>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {isTagsError && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {t("statuses.tagsLoadError", "Не удалось загрузить теги статусов. Назначение тегов временно недоступно.")}
        </div>
      )}

      <Card className="border-slate-200 shadow-sm">
        <CardContent className="p-0">
          {isLoading ? (
            <div className="p-4 space-y-2">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-12 w-full" />
              ))}
            </div>
          ) : statuses.length === 0 ? (
            <div className="text-center py-16 text-slate-400">
              {t("statuses.empty", "У этой сущности ещё нет статусов. Нажмите «Добавить статус», чтобы создать первый.")}
            </div>
          ) : sorted.length === 0 ? (
            <div className="text-center py-16 text-slate-400">
              {t("statuses.noTagMatches", "Нет статусов с выбранным тегом.")}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50">
                  <th className="text-left px-4 py-3 font-medium text-slate-600">{t("statuses.colName", "Название")}</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">{t("statuses.colKey", "Ключ")}</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">{t("statuses.colFlags", "Признаки")}</th>
                  <th className="text-left px-4 py-3 font-medium text-slate-600">{t("statuses.colStatus", "Статус")}</th>
                  <th className="text-right px-4 py-3 font-medium text-slate-600">{t("statuses.colActions", "Действия")}</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((status: Status, idx: number) => (
                  <tr key={status.id} className="border-b border-slate-100 hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-2">
                        <span
                          className="inline-block w-3 h-3 rounded-full border border-black/10"
                          style={{ backgroundColor: status.color }}
                        />
                        <span className="font-medium text-slate-700">{ml(status.nameJson)}</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500 font-mono text-xs">{status.statusKey}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {status.isDefault && (
                          <span className="inline-flex items-center gap-1 text-amber-600 text-xs">
                            <Star className="w-3 h-3 fill-amber-500 text-amber-500" /> {t("statuses.default", "По умолчанию")}
                          </span>
                        )}
                        {status.isFinal && (
                          <span className="inline-flex items-center gap-1 text-slate-500 text-xs">
                            <Flag className="w-3 h-3" /> {t("statuses.final", "Финальный")}
                          </span>
                        )}
                        {status.locksRecord && (
                          <span className="inline-flex items-center gap-1 text-slate-500 text-xs" data-testid="status-locks-record">
                            <Lock className="w-3 h-3 shrink-0" />
                            {t("statuses.locksRecord", "Запрет изменения записи")}
                          </span>
                        )}
                        {status.hideByDefault && (
                          <span className="inline-flex items-center gap-1 text-slate-500 text-xs" data-testid="status-hidden-by-default">
                            <EyeOff className="w-3 h-3 shrink-0" />
                            {t("statuses.hideByDefault", "Скрывать по умолчанию")}
                          </span>
                        )}
                        {status.isArchiveTrigger && (
                          <span className="inline-flex items-center gap-1 text-indigo-600 text-xs">
                            <Archive className="w-3 h-3" />
                            {`${t("statuses.archive", "Архив")}${status.archiveAfterDays > 0 ? ` (${status.archiveAfterDays} ${t("statuses.daysShort", "дн.")})` : ""}`}
                          </span>
                        )}
                        {status.tagIds.map((id) => tagById.get(id)).filter(Boolean).map((tag) => (
                          <Badge
                            key={tag!.id}
                            className="font-normal border-0 text-xs"
                            style={{ backgroundColor: `${tag!.color}20`, color: tag!.color }}
                          >
                            {ml(tag!.nameJson)}
                          </Badge>
                        ))}
                        {!status.isDefault && !status.isFinal && !status.hideByDefault && !status.locksRecord && !status.isArchiveTrigger && status.tagIds.length === 0 && <span className="text-slate-300 text-xs">—</span>}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {status.isActive ? (
                        <Badge className="bg-emerald-100 text-emerald-700 border-0 font-normal">{t("statuses.active", "Активно")}</Badge>
                      ) : (
                        <Badge className="bg-slate-100 text-slate-500 border-0 font-normal">{t("statuses.hidden", "Скрыто")}</Badge>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400" disabled={idx === 0 || reorderMutation.isPending} onClick={() => move(sorted, idx, -1)}>
                          <ChevronUp className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-slate-400" disabled={idx === sorted.length - 1 || reorderMutation.isPending} onClick={() => move(sorted, idx, 1)}>
                          <ChevronDown className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => openEdit(status)}>
                          <Pencil className="w-3.5 h-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8 text-red-500" onClick={() => setDeleteStatus(status)}>
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingStatus ? t("statuses.editTitle", "Редактировать статус") : t("statuses.newTitle", "Новый статус")}</DialogTitle>
            <DialogDescription>
              {t("statuses.dialogDesc", "Статус — это этап жизненного цикла записи (например, «Новая», «В работе», «Завершена»).")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <MultilingualInput label={t("statuses.colName", "Название")} value={nameJson} onChange={setNameJson} required />
            <div className="space-y-1.5">
              <Label>{t("statuses.systemKey", "Системный ключ")}</Label>
              <Input
                value={statusKey}
                onChange={(e) => setStatusKey(e.target.value)}
                placeholder={t("statuses.keyAutoPlaceholder", "Сгенерируется автоматически")}
                className="font-mono"
              />
              <p className="text-xs text-slate-400">
                {t("statuses.keyHintAuto", "Необязательно. Если оставить пустым, ключ будет создан автоматически из названия. Только строчные латинские буквы, цифры и подчёркивания. Уникален в пределах сущности.")}
              </p>
            </div>
            <div className="space-y-1.5">
              <ColorPickerControl label={t("statuses.color", "Цвет")} value={color} onChange={setColor} />
              <div className="flex flex-wrap items-center gap-2">
                {PRESET_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`w-7 h-7 rounded-full border-2 transition ${color === c ? "border-slate-800 scale-110" : "border-transparent"}`}
                    style={{ backgroundColor: c }}
                    aria-label={c}
                  />
                ))}
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>{t("statuses.order", "Порядок")}</Label>
              <Input type="number" value={sortOrder} onChange={(e) => setSortOrder(Number(e.target.value))} />
            </div>
              <div className="space-y-2">
                {statusTags.length > 0 && <Label>{t("statuses.tags", "Теги")}</Label>}
                <div className="flex flex-wrap gap-2">
                  {statusTags.map((tag) => {
                    const selected = tagIds.includes(tag.id);
                    return (
                      <Button
                        key={tag.id}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        size="sm"
                        className={selected ? "bg-slate-700 hover:bg-slate-800" : ""}
                        onClick={() => {
                          setTagIds((current) => selected ? current.filter((id) => id !== tag.id) : [...current, tag.id]);
                          if (selected && primaryTagId === tag.id) setPrimaryTagId(null);
                        }}
                      >
                        <span className="w-2 h-2 rounded-full me-1.5" style={{ backgroundColor: tag.color }} />
                        {ml(tag.nameJson)}
                      </Button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2">
                  <Switch id="status-show-tags" checked={showTags} onCheckedChange={setShowTags} />
                  <Label htmlFor="status-show-tags">{t("statuses.showTags", "Показывать теги")}</Label>
                </div>
                {showTags && tagIds.length > 0 && (
                  <div className="space-y-1.5">
                    <Label htmlFor="status-primary-tag">{t("statuses.primaryTag", "Основной тег")}</Label>
                    <Select value={primaryTagId == null ? "all" : String(primaryTagId)} onValueChange={value => setPrimaryTagId(value === "all" ? null : Number(value))}>
                      <SelectTrigger id="status-primary-tag"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">{t("statuses.allTagsDisplay", "Все теги")}</SelectItem>
                        {statusTags.filter(tag => tagIds.includes(tag.id)).map(tag => (
                          <SelectItem key={tag.id} value={String(tag.id)}>{ml(tag.nameJson)}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-slate-500">{t("statuses.tagDisplayHint", "Выберите один тег для отображения или показывайте все назначенные теги.")}</p>
                  </div>
                )}
                {statusTags.length > 0 && <div className="flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{t("statuses.tagsWarning", "Изменение тегов может изменить ограничения доступа к статусу и состав показателей/виджетов.")}</span>
                </div>}
              </div>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <div className="flex items-center gap-2">
                <Switch checked={isDefault} onCheckedChange={setIsDefault} id="status-default" />
                <Label htmlFor="status-default">{t("statuses.default", "По умолчанию")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isFinal} onCheckedChange={setIsFinal} id="status-final" />
                <Label htmlFor="status-final">{t("statuses.final", "Финальный")}</Label>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isActive} onCheckedChange={setIsActive} id="status-active" />
                <Label htmlFor="status-active">{t("statuses.active", "Активно")}</Label>
              </div>
            </div>
            <p className="text-xs text-slate-400">
              {t("statuses.defaultHint", "«По умолчанию» назначается новым записям. У сущности может быть только один статус по умолчанию.")}
            </p>
            <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="status-hide-by-default" checked={hideByDefault} onCheckedChange={(checked) => setHideByDefault(checked === true)} />
                <Label htmlFor="status-hide-by-default">{t("statuses.hideByDefault", "Скрывать по умолчанию")}</Label>
              </div>
              <p className="text-xs text-slate-500">
                {t("statuses.hideByDefaultHint", "Скрывает колонку этого статуса в канбане и записи с этим статусом в таблице по умолчанию. Пользователь может включить их отображение. Это не архивирование и не ограничение доступа.")}
              </p>
            </div>
            <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-2">
              <div className="flex items-center gap-2">
                <Checkbox id="status-locks-record" checked={locksRecord} onCheckedChange={(checked) => setLocksRecord(checked === true)} data-testid="checkbox-status-locks-record" />
                <Label htmlFor="status-locks-record">{t("statuses.locksRecord", "Запрет изменения записи")}</Label>
              </div>
              <p className="text-xs text-slate-500">
                {t("statuses.locksRecordHint", "Запись в этом статусе нельзя изменить, удалить, сменить ей статус или связи — ни в карточке, ни в таблице. Автоматизации продолжают работать. Чтобы исправить такую запись, сначала снимите эту отметку у статуса.")}
              </p>
            </div>
            <StatusRequiredFieldsEditor entityId={entityId} value={requiredFields} onChange={setRequiredFields} />
            <StatusDocumentRequirementsEditor entityId={entityId} value={requiredDocuments} onChange={setRequiredDocuments} />
            <div className="rounded-md border border-slate-200 bg-slate-50/50 p-3 space-y-3">
              <div className="flex items-center gap-2">
                <Switch checked={isArchiveTrigger} onCheckedChange={setIsArchiveTrigger} id="status-archive-trigger" />
                <Label htmlFor="status-archive-trigger" className="flex items-center gap-1.5">
                  <Archive className="w-3.5 h-3.5 text-slate-500" />
                  {t("statuses.archiveRecords", "Архивировать записи в этом статусе")}
                </Label>
              </div>
              {isArchiveTrigger && (
                <div className="space-y-1.5 pl-1">
                  <Label htmlFor="status-archive-days">{t("statuses.archiveAfterDays", "Архивировать через (дней)")}</Label>
                  <Input
                    id="status-archive-days"
                    type="number"
                    min={0}
                    value={archiveAfterDays}
                    onChange={(e) => setArchiveAfterDays(Math.max(0, Number(e.target.value)))}
                    className="w-32"
                  />
                  <p className="text-xs text-slate-400">
                    {archiveAfterDays === 0
                      ? t("statuses.archiveImmediate", "0 — запись архивируется сразу при переходе в этот статус.")
                      : `${t("statuses.archiveDelayedPre", "Запись будет скрыта в архив через")} ${archiveAfterDays} ${t("statuses.archiveDelayedPost", "дн. после перехода в этот статус.")}`}
                  </p>
                </div>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>{t("statuses.cancel", "Отмена")}</Button>
            <Button onClick={handleSubmit} disabled={isPending || (!!color && !/^#[0-9a-f]{6}$/i.test(color))} className="bg-blue-600 hover:bg-blue-700">
              {isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : editingStatus ? t("statuses.save", "Сохранить") : t("statuses.create", "Создать")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteStatus} onOpenChange={(o) => !o && setDeleteStatus(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("statuses.deleteConfirmTitle", "Удалить статус?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {`"${ml(deleteStatus?.nameJson)}" ${t("statuses.deleteConfirmDesc", "будет удалён безвозвратно.")}`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("statuses.cancel", "Отмена")}</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={() => deleteStatus && deleteMutation.mutate({ id: deleteStatus.id })}
            >
              {t("statuses.delete", "Удалить")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function extractError(err: unknown): string | undefined {
  if (err && typeof err === "object") {
    const data = (err as { data?: { error?: unknown } }).data;
    if (data && typeof data.error === "string" && data.error.trim()) return data.error;
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return undefined;
}
