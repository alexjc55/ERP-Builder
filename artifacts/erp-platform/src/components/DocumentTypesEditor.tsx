import { useState } from "react";
import type { FileSource, FileDocumentType as ApiFileDocumentType } from "@workspace/api-client-react";
import { ChevronDown, ChevronUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FileDestinationSettings } from "@/components/FileDestinationSettings";
import { type DriveNameSection } from "@/lib/driveNaming";
import { useLang } from "@/lib/i18n";
import { MULTI_FILES_FIELD_PREFIX, MULTI_FILES_FIELD_TEXT } from "@/lib/multiFilesTranslations";
import { cleanDocumentTypes, newStableId, normalizeDocumentTypes } from "@/lib/multiFiles";

export type DocumentTypeDraft = {
  id: string;
  name: string;
  allowedSources: FileSource[];
  driveFolderId: string;
  localFolderId: number | null;
  nameTemplate: DriveNameSection[];
  nameTemplateEnabled: boolean;
};

export function documentTypesToDrafts(config: unknown): DocumentTypeDraft[] {
  return normalizeDocumentTypes(config).map((d) => {
    const tpl = (Array.isArray(d.nameTemplateJson) ? d.nameTemplateJson : []) as DriveNameSection[];
    return {
      id: d.id,
      name: d.name,
      allowedSources: (d.allowedSources?.length ? d.allowedSources : ["server"]) as FileSource[],
      driveFolderId: d.driveFolderId ?? "",
      localFolderId: d.localFolderId ?? null,
      nameTemplate: tpl,
      nameTemplateEnabled: tpl.length > 0,
    };
  });
}

/** Same cleaning rules as the single-file payload (template sections included). */
export function draftsToDocumentTypes(drafts: DocumentTypeDraft[]): ApiFileDocumentType[] {
  // cleanDocumentTypes never emits a null localFolderId, so the API shape holds.
  return cleanDocumentTypes(
    drafts.map((d) => ({
      id: d.id,
      name: d.name,
      allowedSources: d.allowedSources,
      driveFolderId: d.driveFolderId || undefined,
      localFolderId: d.localFolderId,
      nameTemplateJson: d.nameTemplateEnabled
        ? d.nameTemplate.filter((s) =>
            s.kind === "text" ? Boolean(s.text?.trim()) : s.kind === "field" ? Boolean(s.fieldKey) : true,
          )
        : [],
    })),
  ) as ApiFileDocumentType[];
}

export function DocumentTypesEditor({
  t,
  entityId,
  value,
  onChange,
}: {
  t: (key: string, def: string) => string;
  entityId: number;
  value: DocumentTypeDraft[];
  onChange: (v: DocumentTypeDraft[]) => void;
}) {
  const { lang } = useLang();
  const tx = (k: keyof typeof MULTI_FILES_FIELD_TEXT) =>
    t(`${MULTI_FILES_FIELD_PREFIX}${k}`, (MULTI_FILES_FIELD_TEXT[k] as Record<string, string>)[lang] ?? MULTI_FILES_FIELD_TEXT[k].ru);
  const [openId, setOpenId] = useState<string | null>(null);
  const patch = (id: string, p: Partial<DocumentTypeDraft>) =>
    onChange(value.map((d) => (d.id === id ? { ...d, ...p } : d)));
  const valid = value.length > 0 && value.every((d) => d.name.trim() !== "");

  return (
    <div className="space-y-2" data-testid="files-document-types">
      <Label>{tx("title")}</Label>
      <p className="text-xs text-slate-400">{tx("hint")}</p>
      {value.map((d, i) => {
        const open = openId === d.id;
        return (
          <div key={d.id} className="rounded-md border border-slate-200 bg-slate-50/40" data-testid={`doc-type-${i}`}>
            <div className="flex items-center gap-1.5 p-2">
              <span className="w-5 shrink-0 text-center text-xs tabular-nums text-slate-400">{i + 1}</span>
              <Input
                value={d.name}
                onChange={(e) => patch(d.id, { name: e.target.value })}
                placeholder={tx("name")}
                className="h-8 flex-1"
                data-testid={`input-doc-type-name-${i}`}
              />
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0"
                data-testid={`button-doc-type-toggle-${i}`} onClick={() => setOpenId(open ? null : d.id)}>
                {open ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </Button>
              <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-slate-400 hover:text-red-600"
                title={`${tx("remove")}. ${tx("removeNote")}`} data-testid={`button-doc-type-remove-${i}`}
                onClick={() => onChange(value.filter((x) => x.id !== d.id))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            {open && (
              <div className="space-y-2 border-t border-slate-200 bg-white p-3">
                <FileDestinationSettings
                  t={t}
                  entityId={entityId}
                  idPrefix={`fcd-doc-${d.id}`}
                  allowedSources={d.allowedSources}
                  setAllowedSources={(v) => patch(d.id, { allowedSources: v })}
                  localFolderId={d.localFolderId}
                  setLocalFolderId={(v) => patch(d.id, { localFolderId: v })}
                  driveFolderId={d.driveFolderId}
                  setDriveFolderId={(v) => patch(d.id, { driveFolderId: v })}
                  nameTemplate={d.nameTemplate}
                  setNameTemplate={(v) => patch(d.id, { nameTemplate: v })}
                  nameTemplateEnabled={d.nameTemplateEnabled}
                  setNameTemplateEnabled={(v) => patch(d.id, { nameTemplateEnabled: v })}
                />
              </div>
            )}
          </div>
        );
      })}
      <Button type="button" variant="outline" size="sm" className="gap-1.5" data-testid="button-doc-type-add"
        onClick={() => {
          const id = newStableId("dt");
          onChange([...value, { id, name: "", allowedSources: ["server"], driveFolderId: "", localFolderId: null, nameTemplate: [], nameTemplateEnabled: false }]);
          setOpenId(id);
        }}>
        <Plus className="h-3.5 w-3.5" /> {tx("add")}
      </Button>
      {!valid && <p className="text-xs text-amber-600">{tx("required")}</p>}
    </div>
  );
}
