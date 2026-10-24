import { useListGoogleDriveFolders, useListLocalFolders, type FileSource } from "@workspace/api-client-react";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { FileSourcesConfig } from "@/components/FileSourcesConfig";
import { DriveNameTemplateEditor } from "@/components/DriveNameTemplateEditor";
import { type DriveNameSection } from "@/lib/driveNaming";

/** Flatten managed Drive folders into a depth-ordered list for indented display. */
export function flattenDriveFolders<T extends { id: number; parentId?: number | null }>(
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

/**
 * The ONE file-destination editor (sources, server folder, Drive folder, Drive
 * name template). Used by a single `file` field and by every document type of
 * a `files` field so their settings can never diverge.
 */
export function FileDestinationSettings({
  t,
  entityId,
  idPrefix,
  allowedSources,
  setAllowedSources,
  localFolderId,
  setLocalFolderId,
  driveFolderId,
  setDriveFolderId,
  nameTemplate,
  setNameTemplate,
  nameTemplateEnabled,
  setNameTemplateEnabled,
}: {
  t: (key: string, def: string) => string;
  entityId: number;
  idPrefix: string;
  allowedSources: FileSource[];
  setAllowedSources: (v: FileSource[]) => void;
  localFolderId: number | null;
  setLocalFolderId: (v: number | null) => void;
  driveFolderId: string;
  setDriveFolderId: (v: string) => void;
  nameTemplate: DriveNameSection[];
  setNameTemplate: (v: DriveNameSection[]) => void;
  nameTemplateEnabled: boolean;
  setNameTemplateEnabled: (v: boolean) => void;
}) {
  const { data: driveFolders = [] } = useListGoogleDriveFolders();
  const { data: localFolders = [] } = useListLocalFolders();
  return (
    <>
      <Label>{t("fields.fileSources", "Разрешённые источники файлов")}</Label>
      <p className="text-xs text-slate-400">
        {t("fields.fileSourcesHint", "Выберите, как пользователи смогут прикреплять файлы. Должен быть выбран хотя бы один источник.")}
      </p>
      <FileSourcesConfig
        value={allowedSources}
        onChange={setAllowedSources}
        t={t}
        idPrefix={idPrefix}
      />
      {allowedSources.includes("server") && (
        <div className="space-y-1.5 pt-2">
          <Label>{t("fields.localFolder", "Папка на сервере")}</Label>
          <p className="text-xs text-slate-400">
            {t(
              "fields.localFolderHint",
              "Куда сохранять загруженные файлы этого поля. По умолчанию — папка «Общая».",
            )}
          </p>
          <Select
            value={localFolderId != null ? String(localFolderId) : "__default__"}
            onValueChange={(v) => setLocalFolderId(v === "__default__" ? null : Number(v))}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">
                {t("fields.localFolderDefault", "По умолчанию (Общая)")}
              </SelectItem>
              {flattenDriveFolders(localFolders).map(({ folder, depth }) => (
                <SelectItem key={folder.id} value={String(folder.id)}>
                  {depth > 0 ? "\u00A0".repeat(depth * 3) + "└ " : ""}
                  {folder.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {allowedSources.includes("gdrive") && (
        <div className="space-y-1.5 pt-2">
          <Label>{t("fields.driveFolder", "Папка Google Drive")}</Label>
          <p className="text-xs text-slate-400">
            {t(
              "fields.driveFolderHint",
              "Куда загружать файлы этого поля. По умолчанию — основная папка «ERP Uploads».",
            )}
          </p>
          <Select
            value={driveFolderId || "__default__"}
            onValueChange={(v) => setDriveFolderId(v === "__default__" ? "" : v)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__default__">
                {t("fields.driveFolderDefault", "По умолчанию (ERP Uploads)")}
              </SelectItem>
              {flattenDriveFolders(driveFolders).map(({ folder, depth }) => (
                <SelectItem key={folder.driveFolderId} value={folder.driveFolderId}>
                  {depth > 0 ? "\u00A0".repeat(depth * 3) + "└ " : ""}
                  {folder.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="space-y-1.5 pt-2">
            <div className="flex items-center gap-2">
              <Switch checked={nameTemplateEnabled} onCheckedChange={setNameTemplateEnabled} />
              <Label className="cursor-pointer" onClick={() => setNameTemplateEnabled(!nameTemplateEnabled)}>
                {t("fields.driveNameTemplate", "Формировать имя файла")}
              </Label>
            </div>
            {nameTemplateEnabled ? (
              <>
                <p className="text-xs text-slate-400">
                  {t(
                    "fields.driveNameTemplateHint",
                    "Собственный шаблон имени для файлов этого поля. Секции склеиваются через «_», расширение сохраняется. Имеет приоритет над шаблоном папки.",
                  )}
                </p>
                <DriveNameTemplateEditor
                  sections={nameTemplate}
                  onChange={setNameTemplate}
                  t={t}
                  defaultSource={`e:${entityId}`}
                />
              </>
            ) : (
              <p className="text-xs text-slate-400">
                {t(
                  "fields.driveNameTemplateOff",
                  "Используется шаблон имени папки Google Drive, если он настроен; иначе — исходное имя файла.",
                )}
              </p>
            )}
          </div>
        </div>
      )}
    </>
  );
}
