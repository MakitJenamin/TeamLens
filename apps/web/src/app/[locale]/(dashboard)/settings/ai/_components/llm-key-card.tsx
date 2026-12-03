"use client";

import { CheckCircle2Icon, KeyRoundIcon, XCircleIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  type LlmKey,
  type LlmProvider,
  type PutLlmKeyRequest,
  useDeleteLlmKey,
  useLlmKey,
  useSaveLlmKey,
  useTestLlmKey,
} from "./api";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useErrorMessage } from "./error-message";

const DEEPSEEK_BASE_URL = "https://api.deepseek.com/v1";

type PresetId = "anthropic" | "openai_compatible" | "deepseek";

interface ProviderPreset {
  provider: LlmProvider;
  /** Base URL cố định (ẩn ô nhập). `null` với OpenAI-compatible thì người dùng tự nhập. */
  baseUrl: string | null;
  defaultModel: string;
  /** Gợi ý model (datalist). */
  models: string[];
  keyRequired: boolean;
}

/** Các thẻ provider trên form. DeepSeek là preset của `openai_compatible`, không phải provider riêng. */
const PROVIDER_PRESETS: Record<PresetId, ProviderPreset> = {
  anthropic: {
    provider: "anthropic",
    baseUrl: null,
    defaultModel: "",
    models: ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-5-5"],
    keyRequired: true,
  },
  openai_compatible: {
    provider: "openai_compatible",
    baseUrl: null,
    defaultModel: "",
    models: [],
    keyRequired: false,
  },
  deepseek: {
    provider: "openai_compatible",
    baseUrl: DEEPSEEK_BASE_URL,
    defaultModel: "deepseek-flash",
    models: ["deepseek-flash", "deepseek-v4-pro"],
    keyRequired: true,
  },
};

const PRESET_IDS = Object.keys(PROVIDER_PRESETS) as PresetId[];

/** Gợi ý base URL cho OpenAI-compatible (datalist). */
export const BASE_URL_SUGGESTIONS = [
  "http://localhost:11434/v1",
  "https://api.openai.com/v1",
  "https://openrouter.ai/api/v1",
  DEEPSEEK_BASE_URL,
  "http://localhost:1234/v1",
];

/** Thẻ ứng với key đã lưu: base URL trùng một preset thì chọn preset đó. */
function presetOf(saved: LlmKey | null): PresetId {
  if (!saved) return "anthropic";
  const base = saved.baseUrl?.trim().replace(/\/+$/, "");
  const match = PRESET_IDS.find((id) => {
    const preset = PROVIDER_PRESETS[id];
    return preset.baseUrl !== null && preset.provider === saved.provider && preset.baseUrl === base;
  });
  return match ?? saved.provider;
}

/** Thẻ "API key của tôi": provider, base URL, model, key; Kiểm tra, Lưu, Xóa key. */
export function LlmKeyCard() {
  const t = useTranslations("aiSettings.llmKey");
  const key = useLlmKey();

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>{t("title")}</h2>
        </CardTitle>
        <CardDescription>{t("hint")}</CardDescription>
        <CardDescription>{t("dataSent")}</CardDescription>
        {key.isSuccess && !key.data && <p className="text-warning text-sm font-medium">{t("statusNone")}</p>}
      </CardHeader>
      <CardContent className="space-y-5">
        {key.data && <ActiveKey saved={key.data} />}
        {key.isPending ? (
          <div className="space-y-3" aria-busy="true">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-2/3" />
          </div>
        ) : key.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {t("loadError")}
          </p>
        ) : (
          // Đổi key (lưu/xóa) thì dựng lại form với giá trị mới.
          <LlmKeyForm key={key.data?.updatedAt ?? "none"} saved={key.data} />
        )}
      </CardContent>
    </Card>
  );
}

/** 4 ký tự cuối của key từ `keyHint` dạng "…a1B2" (rỗng nếu không dùng key). */
const keyTail = (hint: string) => hint.replace(/^[.…]+/u, "");
const maskKey = (hint: string) => `••••••••${keyTail(hint)}`;

/** Khung "Key đang dùng": nhà cung cấp, model và key che (chỉ 4 ký tự cuối, server không trả nguyên key). */
function ActiveKey({ saved }: { saved: LlmKey }) {
  const t = useTranslations("aiSettings.llmKey");
  const format = useFormatter();
  const tail = keyTail(saved.keyHint);
  return (
    <section
      aria-label={t("active")}
      className="border-success/40 bg-success/5 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-3"
    >
      <KeyRoundIcon className="text-success size-5 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 text-sm font-medium">
          {t(`providers.${presetOf(saved)}`)}
          <span className="text-muted-foreground">·</span>
          <span className="break-all">{saved.model}</span>
        </p>
        <p className="text-muted-foreground mt-0.5 font-mono text-sm" aria-label={t("maskedKey")}>
          {tail ? maskKey(saved.keyHint) : t("noApiKey")}
        </p>
      </div>
      <div className="flex flex-col items-end gap-0.5 text-xs">
        <span className="text-success inline-flex items-center gap-1.5 font-medium">
          <span className="bg-success size-1.5 rounded-full" aria-hidden />
          {t("inUse")}
        </span>
        <span className="text-muted-foreground">
          {format.dateTime(new Date(saved.updatedAt), { dateStyle: "short", timeStyle: "short" })}
        </span>
      </div>
    </section>
  );
}

type Status = { kind: "ok"; message: string } | { kind: "error"; message: string } | null;

function LlmKeyForm({ saved }: { saved: LlmKey | null }) {
  const t = useTranslations("aiSettings.llmKey");
  const errorMessage = useErrorMessage();
  const id = useId();
  const savedPreset = presetOf(saved);
  const [presetId, setPresetId] = useState<PresetId>(savedPreset);
  const preset = PROVIDER_PRESETS[presetId];
  const [baseUrl, setBaseUrl] = useState(PROVIDER_PRESETS[savedPreset].baseUrl ? "" : (saved?.baseUrl ?? ""));
  const [model, setModel] = useState(saved?.model ?? "");
  const [apiKey, setApiKey] = useState("");
  const [status, setStatus] = useState<Status>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const save = useSaveLlmKey();
  const test = useTestLlmKey();
  const remove = useDeleteLlmKey();
  const busy = save.isPending || test.isPending || remove.isPending;
  const customBaseUrl = preset.provider === "openai_compatible" && preset.baseUrl === null;

  /**
   * Body chung cho Lưu và Kiểm tra. Ô key trống: đã có key thì giữ key cũ (bỏ trường);
   * chưa có key mà provider không bắt buộc key thì gửi chuỗi rỗng (Ollama không cần key).
   */
  function buildBody(): PutLlmKeyRequest | null {
    const trimmedKey = apiKey.trim();
    const body: PutLlmKeyRequest = {
      provider: preset.provider,
      baseUrl: preset.baseUrl ?? (customBaseUrl ? baseUrl.trim() : null),
      model: model.trim(),
    };
    if (trimmedKey) body.apiKey = trimmedKey;
    else if (!saved) {
      if (preset.keyRequired) {
        setStatus({ kind: "error", message: t("apiKeyRequired") });
        return null;
      }
      body.apiKey = "";
    }
    return body;
  }

  function onTest() {
    const body = buildBody();
    if (!body) return;
    setStatus(null);
    test.mutate(body, {
      onSuccess: (res) =>
        setStatus({
          kind: "ok",
          message: t("testOk", {
            model: res.model,
            provider: t(`providers.${presetId}`),
            latency: res.latencyMs,
          }),
        }),
      onError: (error) => setStatus({ kind: "error", message: errorMessage(error) }),
    });
  }

  function onSave(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = buildBody();
    if (!body) return;
    setStatus(null);
    save.mutate(body, {
      onSuccess: () => toast.success(t("saved")),
      onError: (error) => setStatus({ kind: "error", message: errorMessage(error) }),
    });
  }

  function onDelete() {
    remove.mutate(undefined, {
      onSuccess: () => toast.success(t("deleted")),
      onError: (error) => setStatus({ kind: "error", message: errorMessage(error) }),
    });
  }

  const apiKeyHint = saved ? t("apiKeySaved") : preset.keyRequired ? null : t("apiKeyOptional");

  function choosePreset(next: PresetId) {
    setPresetId(next);
    // Về thẻ của key đã lưu thì trả lại model đã lưu, sang thẻ khác thì lấy model mặc định của thẻ.
    setModel(next === savedPreset ? (saved?.model ?? "") : PROVIDER_PRESETS[next].defaultModel);
    setStatus(null);
  }

  return (
    <form onSubmit={onSave} className="space-y-4">
      <fieldset disabled={busy} className="space-y-4">
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">{t("provider")}</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {PRESET_IDS.map((value) => (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer items-start gap-2 rounded-lg border p-3 text-sm has-focus-visible:ring-2 has-focus-visible:ring-ring",
                  presetId === value && "border-primary bg-primary/5",
                )}
              >
                <input
                  type="radio"
                  name="provider"
                  value={value}
                  checked={presetId === value}
                  onChange={() => choosePreset(value)}
                  className="mt-0.5 accent-primary"
                />
                <span className="grid content-start gap-0.5">
                  <span className="font-medium">{t(`providers.${value}`)}</span>
                  {t.has(`providerHint.${value}`) && (
                    <span className="text-muted-foreground">{t(`providerHint.${value}`)}</span>
                  )}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {customBaseUrl && (
          <label className="grid gap-1 text-sm font-medium">
            {t("baseUrl")}
            <Input
              name="baseUrl"
              type="url"
              required
              list={`${id}-base-urls`}
              placeholder="http://localhost:11434/v1"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
            />
            <datalist id={`${id}-base-urls`}>
              {BASE_URL_SUGGESTIONS.map((url) => (
                <option key={url} value={url} />
              ))}
            </datalist>
          </label>
        )}

        <label className="grid gap-1 text-sm font-medium">
          {t("model")}
          <Input
            name="model"
            required
            list={preset.models.length > 0 ? `${id}-models` : undefined}
            placeholder={t(`modelPlaceholder.${presetId}`)}
            value={model}
            onChange={(e) => setModel(e.target.value)}
          />
          {preset.models.length > 0 && (
            <datalist id={`${id}-models`}>
              {preset.models.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          )}
        </label>

        <label className="grid gap-1 text-sm font-medium">
          {t("apiKey")}
          <Input
            name="apiKey"
            type="password"
            autoComplete="off"
            placeholder={saved?.keyHint ? maskKey(saved.keyHint) : undefined}
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          {apiKeyHint && <span className="text-xs font-normal text-muted-foreground">{apiKeyHint}</span>}
        </label>
      </fieldset>

      {status && (
        <p
          role={status.kind === "error" ? "alert" : "status"}
          className={cn(
            "flex items-start gap-2 text-sm",
            status.kind === "error" ? "text-destructive" : "text-emerald-700 dark:text-emerald-400",
          )}
        >
          {status.kind === "error" ? (
            <XCircleIcon className="mt-0.5 size-4 shrink-0" />
          ) : (
            <CheckCircle2Icon className="mt-0.5 size-4 shrink-0" />
          )}
          {status.message}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" disabled={busy} onClick={onTest}>
          {test.isPending ? t("testing") : t("test")}
        </Button>
        <Button type="submit" disabled={busy}>
          {save.isPending ? t("saving") : t("save")}
        </Button>
        {saved && (
          <Button
            type="button"
            variant="destructive"
            className="sm:ml-auto"
            disabled={busy}
            onClick={() => setConfirmOpen(true)}
          >
            {t("delete")}
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={t("confirmDeleteTitle")}
        description={t("confirmDeleteBody")}
        confirmLabel={t("confirmDelete")}
        onConfirm={onDelete}
      />
    </form>
  );
}
