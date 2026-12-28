import { useEffect, useState } from "react";
import {
  getGetSettingsQueryKey,
  useGetSettings,
  useLogin,
} from "@workspace/api-client-react";
import { useAuth } from "@/lib/auth";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { getML, useT, type Lang } from "@/lib/i18n";
import { Building2, Loader2 } from "lucide-react";

export default function LoginPage({ stayOnPage = false }: { stayOnPage?: boolean } = {}) {
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const [waitSeconds, setWaitSeconds] = useState(0);
  useEffect(() => {
    if (!waitSeconds) return;
    const timer = setTimeout(() => setWaitSeconds((seconds) => Math.max(0, seconds - 1)), 1000);
    return () => clearTimeout(timer);
  }, [waitSeconds]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { login } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const t = useT();
  const { data: settings } = useGetSettings({
    query: { queryKey: getGetSettingsQueryKey() },
  });
  const brandLanguage = (settings?.defaultLanguage as Lang | undefined) ?? "ru";
  const brandName = getML(settings?.appNameJson, brandLanguage) || "ERP Builder";
  const brandSubtitle =
    getML(settings?.subtitleJson, brandLanguage) || "Production Platform";
  const legal = {
    ru: ["Внутренняя система управления проектами, заказами и производством. Google Drive используется для хранения рабочих документов.", "Политика конфиденциальности", "Условия использования"],
    he: ["מערכת פנימית לניהול פרויקטים, הזמנות וייצור. מסמכי עבודה נשמרים ב-Google Drive כאשר החיבור פעיל.", "מדיניות פרטיות", "תנאי שימוש"],
    en: ["Internal ERP for managing projects, orders and production. Google Drive stores work documents when connected.", "Privacy Policy", "Terms of Service"],
  }[brandLanguage] ?? [];
  const brandLogoUrl = settings?.logoObjectPath
    ? `/api/storage/branding-logo?v=${encodeURIComponent(settings.updatedAt)}`
    : null;

  const loginMutation = useLogin({
    mutation: {
      onSuccess: (data) => {
        login(data.token, data.user);
        if (!stayOnPage) setLocation("/");
      },
      onError: (error) => {
        const status = (error as { status?: number }).status;
        if (status === 429) {
          const seconds = Number((error as { data?: { retryAfterSeconds?: number } }).data?.retryAfterSeconds);
          setWaitSeconds(Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 60);
        }
        toast({
          title: t("login.error", "Ошибка входа"),
          description: status === 429
            ? t("login.rateLimited", "Слишком много попыток входа. Дождитесь окончания отсчёта и повторите.")
            : status === 401
            ? t("login.errorDesc", "Неверный email или пароль")
            : t("securityAudit.loginUnavailable", "Не удалось выполнить вход: ошибка сервера или соединения. Это не подтверждает неверный пароль."),
          variant: "destructive",
        });
      },
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (waitSeconds > 0) return;
    loginMutation.mutate({ data: { email, password } });
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-md">
        <div className="flex justify-center mb-8">
          <div className="flex items-center gap-3 text-white">
            {brandLogoUrl && brandLogoUrl !== failedLogo ? (
              <img
                src={brandLogoUrl}
                onError={() => setFailedLogo(brandLogoUrl)}
                alt=""
                className="w-12 h-12 rounded-xl object-contain shadow-lg"
              />
            ) : (
              <div className="w-12 h-12 bg-blue-600 rounded-xl flex items-center justify-center shadow-lg">
                <Building2 className="w-7 h-7" />
              </div>
            )}
            <div>
              <div className="text-xl font-bold">{brandName}</div>
              <div className="text-sm text-slate-400">{brandSubtitle}</div>
            </div>
          </div>
        </div>

        <Card className="border-slate-700 shadow-2xl bg-slate-800/50 backdrop-blur">
          <CardHeader className="space-y-1">
            <CardTitle className="text-2xl text-white">{t("login.title", "Вход в систему")}</CardTitle>
            <CardDescription className="text-slate-400">
              {t("login.subtitle", "Введите ваши учётные данные для доступа к платформе")}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="email" className="text-slate-200">Email</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="admin@erp.local"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                  className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-500 focus:border-blue-500"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="password" className="text-slate-200">{t("login.password", "Пароль")}</Label>
                <PasswordInput
                  id="password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="bg-slate-700 border-slate-600 text-white placeholder:text-slate-500 focus:border-blue-500"
                />
              </div>
              <Button
                type="submit"
                className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold"
                disabled={loginMutation.isPending || waitSeconds > 0}
              >
                {waitSeconds > 0 ? `${t("login.retryInSeconds", "Повторить через (сек.)")}: ${waitSeconds}` : loginMutation.isPending ? (
                  <><Loader2 className="w-4 h-4 mr-2 animate-spin" />{t("login.loggingIn", "Вход...")}</>
                ) : (
                  t("login.submit", "Войти")
                )}
              </Button>
            </form>
          </CardContent>
        </Card>

        <footer lang={brandLanguage} dir={brandLanguage === "he" ? "rtl" : "ltr"} className="mt-6 text-center text-xs leading-5 text-slate-300">
          <p>{legal[0]}</p>
          <nav className="mt-2 flex flex-wrap justify-center gap-x-4 text-blue-300 underline underline-offset-4">
            <a href={`${import.meta.env.BASE_URL}privacy-policy.html`} hrefLang="en" target="_blank" rel="noopener noreferrer">{legal[1]}</a>
            <a href={`${import.meta.env.BASE_URL}terms-of-service.html`} hrefLang="en" target="_blank" rel="noopener noreferrer">{legal[2]}</a>
          </nav>
        </footer>
        <p className="text-center text-xs text-slate-400 mt-3">
          {brandName} © 2026
        </p>
      </div>
    </div>
  );
}
