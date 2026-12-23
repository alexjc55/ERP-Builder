import { FieldRequestBanner } from "@/pages/admin/field-requests";
import { useAuth } from "@/lib/auth";
import { ActivityBell } from "@/components/activity/ActivityBell";
import { useML, useT, useLang, LANGS } from "@/lib/i18n";
import { adminCapForPath } from "@/lib/permissions";
import {
  useListPages,
  useGetSettings,
  useGetAdminOperationalAlerts,
  getGetAdminOperationalAlertsQueryKey,
} from "@workspace/api-client-react";
import type { Page } from "@workspace/api-client-react";
import { useLocation, Link } from "wouter";
import {
  Building2, Languages, Settings, LayoutDashboard, ListChecks,
  LogOut, ChevronDown, ChevronRight,
  Menu, X, Check, UserCog, Eye,
  PanelLeftClose, PanelLeftOpen, RefreshCw, AlertTriangle,
} from "lucide-react";
import { getIconComponent } from "@/lib/icons";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useQueryClient } from "@tanstack/react-query";
import { refreshManualDataPaths } from "@/lib/manualDataRefresh";
import SecurityAlertBanner from "@/components/security/SecurityAlertBanner";

function SidebarItem({
  name,
  icon,
  route,
  children,
  depth = 0,
  collapsed = false,
  defaultExpanded = true,
}: {
  name: string;
  icon?: string;
  route?: string;
  children?: React.ReactNode;
  depth?: number;
  collapsed?: boolean;
  defaultExpanded?: boolean;
}) {
  const [location] = useLocation();
  const [expanded, setExpanded] = useState(defaultExpanded);
  const hasChildren = !!children;
  const isActive = route ? (route === "/" ? location === route : location.startsWith(route)) : false;
  const IconComp = getIconComponent(icon, LayoutDashboard);

  // Collapsed (icon rail) — groups are flattened by the parent, so here we only
  // ever render leaf links as centered icons with a tooltip.
  if (collapsed) {
    return (
      <Link
        href={route || "/"}
        title={name}
        className={cn(
          "flex items-center justify-center px-0 py-2.5 rounded-lg transition-colors",
          "text-slate-300 hover:bg-slate-700/60 hover:text-white",
          isActive && "bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 hover:text-blue-300"
        )}
      >
        <IconComp className={cn("w-5 h-5 shrink-0", isActive ? "text-blue-400" : "text-slate-400")} />
      </Link>
    );
  }

  if (hasChildren) {
    return (
      <div>
        <button
          onClick={() => setExpanded(!expanded)}
          aria-expanded={expanded}
          className={cn(
            "w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors",
            "text-slate-300 hover:bg-slate-700/60 hover:text-white",
            depth > 0 && "ps-6"
          )}
        >
          <IconComp className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="flex-1 text-start">{name}</span>
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          )}
        </button>
        {expanded && <div className="mt-0.5 space-y-0.5">{children}</div>}
      </div>
    );
  }

  return (
    <Link
      href={route || "/"}
      className={cn(
        "flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors",
        depth === 0
          ? "text-slate-200 hover:bg-slate-700/60 hover:text-white"
          : "text-slate-400 hover:bg-slate-700/60 hover:text-white ps-6",
        isActive && "bg-blue-600/20 text-blue-400 hover:bg-blue-600/30 hover:text-blue-300"
      )}
    >
      <IconComp className={cn("w-4 h-4 shrink-0", isActive ? "text-blue-400" : "text-slate-400")} />
      <span>{name}</span>
      {isActive && <div className="ms-auto w-1.5 h-1.5 rounded-full bg-blue-400" />}
    </Link>
  );
}

export default function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout, isSuperAdmin, canAdmin, canPage, stopImpersonation, isGuest, permissions } = useAuth();
  const ml = useML();
  const t = useT();
  const { lang, setLang } = useLang();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const queryClient = useQueryClient();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshLabel = isRefreshing
    ? t("layout.refreshing", "Обновление данных…")
    : t("layout.refresh", "Обновить данные");
  const refreshData = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await Promise.all([
        queryClient.refetchQueries({ type: "active" }),
        refreshManualDataPaths(),
      ]);
    } finally {
      setIsRefreshing(false);
    }
  };
  const [desktopCollapsed, setDesktopCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("sidebarCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const toggleDesktopSidebar = () =>
    setDesktopCollapsed((v) => {
      const next = !v;
      try {
        localStorage.setItem("sidebarCollapsed", next ? "1" : "0");
      } catch {
        /* ignore persistence errors */
      }
      return next;
    });
  const { data: pagesData } = useListPages();
  const { data: settings } = useGetSettings();
  const maySeeOperationalAlerts = !isGuest && (isSuperAdmin || canAdmin("googleDrive") || canAdmin("inboundIntegrations"));
  const { data: operationalAlerts } = useGetAdminOperationalAlerts({
    query: {
      enabled: maySeeOperationalAlerts,
      refetchInterval: 30_000,
      staleTime: 0,
      retry: false,
      queryKey: getGetAdminOperationalAlertsQueryKey(),
    },
  });

  const brandName = (settings && ml(settings.appNameJson)) || "ERP Builder";
  const brandSubtitle = (settings && ml(settings.subtitleJson)) || "Production Platform";
  const brandLogoUrl = settings?.logoObjectPath
    ? `/api/storage/branding-logo?v=${encodeURIComponent(settings.updatedAt)}`
    : null;

  // A page is visible if: superAdmin (all), the home page ("/"), an admin builder
  // page whose capability is granted, or a content page whose id is granted.
  const isPageVisible = (page: Page): boolean => {
    if (page.path === "/my-tasks") return !isGuest;
    if (isSuperAdmin) return true;
    const path = page.path || "";
    // The home dashboard link hides when every role explicitly denies it
    // (permissions.dashboard === false). Navigation-only; superAdmin bypasses.
    if (path === "/") return permissions?.dashboard !== false;
    if (path.startsWith("/admin/")) {
      const cap = adminCapForPath(path);
      return cap ? canAdmin(cap) : false;
    }
    return canPage(page.id);
  };

  const pages = pagesData || [];
  const tasksPage = pages.find((p: Page) => p.path === "/my-tasks");
  const TasksIcon = getIconComponent(tasksPage?.icon, ListChecks);
  // "Hidden from menu" pages stay active (their records remain reachable) but are not listed.
  const topPages = pages.filter((p: Page) => !p.parentPageId && p.isActive && !p.hideInMenu);
  const subPages = pages.filter((p: Page) => p.parentPageId && p.isActive && !p.hideInMenu);

  const getSubPages = (parentId: number) =>
    subPages
      .filter((p: Page) => p.parentPageId === parentId)
      .filter(isPageVisible)
      .sort((a: Page, b: Page) => a.sortOrder - b.sortOrder);

  const initials = user
    ? `${user.firstName?.[0] || ""}${user.lastName?.[0] || ""}`.toUpperCase() || "U"
    : "U";

  const renderSidebar = (collapsed: boolean) => (
    <div
      className={cn(
        "flex flex-col h-full bg-slate-900 border-r border-slate-700/60 transition-all",
        collapsed ? "w-16" : "w-64"
      )}
    >
      <div
        className={cn(
          "flex items-center border-b border-slate-700/60",
          collapsed ? "flex-col gap-2 px-2 py-4" : "gap-3 px-4 py-5"
        )}
      >
        <div className="w-9 h-9 bg-blue-600 rounded-lg flex items-center justify-center shrink-0 overflow-hidden">
          {brandLogoUrl ? (
            <img src={brandLogoUrl} alt={brandName} className="w-full h-full object-contain" />
          ) : (
            <Building2 className="w-5 h-5 text-white" />
          )}
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="text-sm font-bold text-white leading-tight truncate">{brandName}</div>
            <div className="text-xs text-slate-500 truncate">{brandSubtitle}</div>
          </div>
        )}
        <div className={cn("hidden lg:flex items-center shrink-0", collapsed ? "flex-col gap-1" : "ml-auto gap-1")}>
          {!isGuest && <ActivityBell />}
          <button
            type="button"
            onClick={() => { void refreshData(); }}
            disabled={isRefreshing}
            title={refreshLabel}
            aria-label={refreshLabel}
            data-testid="button-refresh-data-desktop"
            className="flex w-7 h-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-700/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={cn("w-4 h-4", isRefreshing && "animate-spin")} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={toggleDesktopSidebar}
            title={collapsed ? t("layout.expandSidebar", "Развернуть меню") : t("layout.collapseSidebar", "Свернуть меню")}
            aria-label={collapsed ? t("layout.expandSidebar", "Развернуть меню") : t("layout.collapseSidebar", "Свернуть меню")}
            className={cn(
              "flex items-center justify-center rounded-md text-slate-400 hover:bg-slate-700/60 hover:text-white shrink-0",
              collapsed ? "w-9 h-7" : "w-7 h-7"
            )}
          >
            {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
          </button>
        </div>
      </div>

      <nav className={cn("flex-1 overflow-y-auto py-4 space-y-1", collapsed ? "px-2" : "px-3")}>
        {topPages.sort((a: Page, b: Page) => a.sortOrder - b.sortOrder).map((page: Page) => {
          const name = ml(page.nameJson);
          const children = getSubPages(page.id);
          const hasChildPages = subPages.some((p: Page) => p.parentPageId === page.id);

          // Group header: render only if at least one child is visible.
          if (hasChildPages) {
            if (children.length === 0) return null;
            // In the icon rail there is no room for an expandable group, so the
            // group's visible children are flattened into standalone icons.
            if (collapsed) {
              return children.map((child: Page) => (
                <SidebarItem
                  key={child.id}
                  name={ml(child.nameJson)}
                  icon={child.icon || "layout"}
                  route={child.path || "/"}
                  collapsed
                />
              ));
            }
            return (
              <SidebarItem key={`${page.id}:${page.menuDefaultExpanded ?? true}`} defaultExpanded={page.menuDefaultExpanded ?? true} name={name} icon={page.icon || "settings"} depth={0}>
                {children.map((child: Page) => (
                  <SidebarItem
                    key={child.id}
                    name={ml(child.nameJson)}
                    icon={child.icon || "layout"}
                    route={child.path || "/"}
                    depth={1}
                  />
                ))}
              </SidebarItem>
            );
          }

          if (!isPageVisible(page)) return null;
          return (
            <SidebarItem
              key={page.id}
              name={name}
              icon={page.icon || "layout-dashboard"}
              route={page.path || "/"}
              depth={0}
              collapsed={collapsed}
            />
          );
        })}
      </nav>

      <div className={cn("border-t border-slate-700/60", collapsed ? "px-2 py-4 flex justify-center" : "px-3 py-4")}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            {collapsed ? (
              <button
                title={`${user?.firstName || ""} ${user?.lastName || ""}`.trim()}
                className="flex items-center justify-center p-1 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <Avatar className="w-8 h-8 bg-blue-600">
                  <AvatarFallback className="bg-blue-600 text-white text-xs font-semibold">
                    {initials}
                  </AvatarFallback>
                </Avatar>
              </button>
            ) : (
              <button className="w-full flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-slate-800 transition-colors">
                <Avatar className="w-8 h-8 bg-blue-600">
                  <AvatarFallback className="bg-blue-600 text-white text-xs font-semibold">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 text-left min-w-0">
                  <div className="text-sm font-medium text-white truncate">
                    {user?.firstName} {user?.lastName}
                  </div>
                  <div className="text-xs text-slate-500 truncate">{user?.email}</div>
                </div>
                <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
              </button>
            )}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuLabel className="flex items-center gap-2 text-xs font-normal text-slate-500">
              <Languages className="w-4 h-4" />
              {t("layout.language", "Язык")}
            </DropdownMenuLabel>
            {LANGS.map((l) => (
              <DropdownMenuItem
                key={l.code}
                onClick={() => setLang(l.code)}
                className="justify-between"
              >
                <span>{l.label}</span>
                {lang === l.code && <Check className="w-4 h-4 text-blue-600" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/my-tasks" className="flex items-center w-full cursor-pointer" data-testid="link-my-tasks">
                <TasksIcon className="w-4 h-4 mr-2" />
                {tasksPage ? ml(tasksPage.nameJson) : t("activity.myTitle", "Мои задачи")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings" className="flex items-center w-full cursor-pointer">
                <Settings className="w-4 h-4 mr-2" />
                {t("layout.settings", "Настройки")}
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={logout} className="text-red-500 focus:text-red-500">
              <LogOut className="w-4 h-4 mr-2" />
              {t("layout.logout", "Выйти")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      <div className="hidden lg:flex shrink-0">{renderSidebar(desktopCollapsed)}</div>

      {sidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="absolute inset-0 bg-black/50" onClick={() => setSidebarOpen(false)} />
          <div className="absolute left-0 top-0 h-full">{renderSidebar(false)}</div>
        </div>
      )}

      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {(operationalAlerts?.drive || operationalAlerts?.inbound) && (
          <div
            className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 bg-red-50 border-b border-red-200 text-sm text-red-900"
            role="alert"
            data-testid="operational-warning"
          >
            <span className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              {t("layout.operationalWarning", "Требуется внимание администратора")}
            </span>
            {operationalAlerts.drive && (
              <Link href={operationalAlerts.drive.settingsPath} className="underline underline-offset-2 hover:text-red-700">
                {operationalAlerts.drive.state === "reauth_required"
                  ? t("layout.driveReauthWarning", "Google Drive: требуется переподключение")
                  : t("layout.driveTransientWarning", "Google Drive: ошибка соединения")}
              </Link>
            )}
            {operationalAlerts.inbound && (
              <Link href={operationalAlerts.inbound.retryPath} className="underline underline-offset-2 hover:text-red-700">
                {t("layout.inboundFailedWarning", "Необработанные входящие доставки")}: {operationalAlerts.inbound.failedCount}
              </Link>
            )}
          </div>
        )}
        {!isGuest && canAdmin("fieldRequests") && <FieldRequestBanner />}
        <SecurityAlertBanner />
        {isGuest && (
          <div className="flex items-center gap-2 px-4 py-2 bg-sky-100 border-b border-sky-300 text-sm text-sky-900">
            <Eye className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {t("layout.guestMode", "Гостевой доступ — режим только для чтения")}
            </span>
          </div>
        )}
        {user?.impersonator && (
          <div className="flex items-center justify-between gap-3 px-4 py-2 bg-amber-100 border-b border-amber-300 text-sm text-amber-900">
            <span className="flex items-center gap-2 min-w-0">
              <UserCog className="w-4 h-4 shrink-0" />
              <span className="truncate">
                {t("layout.impersonating", "Вы вошли как")}{" "}
                <strong>{user.firstName} {user.lastName}</strong>
              </span>
            </span>
            <Button
              size="sm"
              variant="outline"
              className="h-7 shrink-0 border-amber-400 bg-white hover:bg-amber-50"
              onClick={() => { void stopImpersonation(); }}
            >
              {t("layout.stopImpersonation", "Вернуться к")} {user.impersonator.name}
            </Button>
          </div>
        )}
        <header className="lg:hidden flex items-center gap-3 px-4 py-3 bg-white border-b border-slate-200">
          {!isGuest && <ActivityBell />}
          <Button variant="ghost" size="icon" onClick={() => setSidebarOpen(!sidebarOpen)}>
            {sidebarOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </Button>
          <div className="flex items-center gap-2 min-w-0">
            {brandLogoUrl ? (
              <img src={brandLogoUrl} alt={brandName} className="w-5 h-5 object-contain shrink-0" />
            ) : (
              <Building2 className="w-5 h-5 text-blue-600 shrink-0" />
            )}
            <span className="font-semibold text-slate-800 truncate">{brandName}</span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="ms-auto shrink-0"
            onClick={() => { void refreshData(); }}
            disabled={isRefreshing}
            title={refreshLabel}
            aria-label={refreshLabel}
            data-testid="button-refresh-data-mobile"
          >
            <RefreshCw className={cn("w-5 h-5", isRefreshing && "animate-spin")} aria-hidden="true" />
          </Button>
        </header>

        <main className="flex-1 overflow-y-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
