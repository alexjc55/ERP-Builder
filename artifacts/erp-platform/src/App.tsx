import FieldRequests from "@/pages/admin/field-requests";
import { Switch, Route, Router as WouterRouter, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DirectionProvider } from "@radix-ui/react-direction";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/lib/auth";
import { I18nProvider, dirFor, useLang, useT } from "@/lib/i18n";
import Layout from "@/components/layout/Layout";
import { BrandingFavicon } from "@/components/BrandingFavicon";
import FileLinkPage from "@/pages/file-link";
import LoginPage from "@/pages/login";
import GuestEntryPage from "@/pages/guest";
import DashboardPage from "@/pages/dashboard";
import UsersPage from "@/pages/admin/users";
import RolesPage from "@/pages/admin/roles";
import PagesPage from "@/pages/admin/pages";
import EntitiesPage from "@/pages/admin/entities";
import EntityFieldsPage from "@/pages/admin/entity-fields";
import EntityStatusesPage from "@/pages/admin/entity-statuses";
import EntityRelationsPage from "@/pages/admin/entity-relations";
import EntityViewsPage from "@/pages/admin/entity-views";
import EntityWorkflowPage from "@/pages/admin/entity-workflow";
import EntityAutomationsPage from "@/pages/admin/entity-automations";
import EntityCustomFiltersPage from "@/pages/admin/entity-custom-filters";
import EntityRecordsPage from "@/pages/admin/entity-records";
import TranslationsPage from "@/pages/admin/translations";
import EventsPage from "@/pages/admin/events";
import ModulesPage from "@/pages/admin/modules";
import ColumnGroupsPage from "@/pages/admin/column-groups";
import TagsPage from "@/pages/admin/tags";
import GoogleDrivePage from "@/pages/admin/google-drive";
import AiAgentsPage from "@/pages/admin/ai-agents";
import ImportPage from "@/pages/admin/import";
import FileTrashPage from "@/pages/admin/file-trash";
import InboundIntegrationsListPage from "@/pages/admin/inbound-integrations/list";
import InboundIntegrationWorkspacePage from "@/pages/admin/inbound-integrations/workspace";
import DocumentsPage from "@/pages/admin/documents";
import CardTemplatesPage from "@/pages/admin/card-templates";
import DynamicPage from "@/pages/dynamic";
import SettingsPage from "@/pages/settings";
import MyTasksPage from "@/pages/my-tasks";
import { Loader2, ShieldAlert } from "lucide-react";
import { useListPages, type Page, type RoleAdminCaps } from "@workspace/api-client-react";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (count, error) => {
        const status = (error as { status?: number }).status;
        return status !== 401 && status !== 403 && count < 1;
      },
      staleTime: 30_000,
    },
  },
});

function NoAccess() {
  const t = useT();
  return (
    <div className="p-6">
      <div className="max-w-md mx-auto mt-16 text-center space-y-3">
        <div className="w-14 h-14 rounded-full bg-red-50 flex items-center justify-center mx-auto">
          <ShieldAlert className="w-7 h-7 text-red-500" />
        </div>
        <h1 className="text-xl font-semibold text-slate-800">{t("page.accessDenied", "Доступ запрещён")}</h1>
        <p className="text-sm text-slate-500">
          {t("page.accessDeniedDesc", "У вас нет прав для просмотра этой страницы. Обратитесь к администратору.")}
        </p>
      </div>
    </div>
  );
}

function ProtectedRoute({
  children,
  adminCap,
  superAdminOnly,
}: {
  children: React.ReactNode;
  adminCap?: keyof RoleAdminCaps;
  superAdminOnly?: boolean;
}) {
  const { user, isLoading, canAdmin, isSuperAdmin } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  if (!user) {
    return <Redirect to="/login" />;
  }

  if (superAdminOnly && !isSuperAdmin) {
    return <Layout><NoAccess /></Layout>;
  }

  if (adminCap && !canAdmin(adminCap)) {
    return <Layout><NoAccess /></Layout>;
  }

  return <Layout>{children}</Layout>;
}

function PublicRoute({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-900">
        <Loader2 className="w-8 h-8 animate-spin text-blue-400" />
      </div>
    );
  }

  if (user) {
    return <Redirect to="/" />;
  }

  return <>{children}</>;
}

// The home route ("/") shows the built-in static dashboard by default, but if
// an admin has configured the home page as a metadata-driven dashboard
// (pages.isDashboard for the page whose path is "/"), render the dynamic
// dashboard instead so widgets + the "Настроить" edit mode appear.
function HomeRoute() {
  const { data: pages = [], isLoading } = useListPages();
  const { permissions, isSuperAdmin, canPage } = useAuth();

  if (isLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
      </div>
    );
  }

  // Role start page: when configured (and accessible), "/" opens that page
  // instead of the dashboard. superAdmin without a start page keeps the
  // dashboard.
  const homePageId = permissions?.homePageId;
  if (homePageId != null) {
    const target = pages.find((p: Page) => p.id === homePageId && p.isActive);
    if (target && target.path && target.path !== "/" && (isSuperAdmin || canPage(target.id))) {
      return <Redirect to={target.path} />;
    }
  }

  // Dashboard denied for every role: fall back to the first accessible content
  // page so the user doesn't land on a page they aren't meant to see.
  if (!isSuperAdmin && permissions?.dashboard === false) {
    const fallback = pages
      .filter((p: Page) => p.isActive && p.path && p.path !== "/" && !p.path.startsWith("/admin/") && canPage(p.id))
      .sort((a: Page, b: Page) => a.sortOrder - b.sortOrder)[0];
    if (fallback) return <Redirect to={fallback.path!} />;
    // No accessible content page either: show an explicit no-access screen
    // instead of silently rendering the denied dashboard.
    return <NoAccess />;
  }

  const homePage = pages.find((p: Page) => p.path === "/");
  return homePage?.isDashboard ? <DynamicPage /> : <DashboardPage />;
}

function Router() {
  return (
    <Switch>
      <Route path="/file-link" component={FileLinkPage} />
      <Route path="/login">
        <PublicRoute>
          <LoginPage />
        </PublicRoute>
      </Route>

      <Route path="/guest/:token">
        {(params) => <GuestEntryPage key={params.token} />}
      </Route>

      <Route path="/">
        <ProtectedRoute>
          <HomeRoute />
        </ProtectedRoute>
      </Route>

      <Route path="/my-tasks">
        <ProtectedRoute>
          <MyTasksPage />
        </ProtectedRoute>
      </Route>

      <Route path="/settings">
        <ProtectedRoute>
          <SettingsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/users">
        <ProtectedRoute adminCap="users">
          <UsersPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/roles">
        <ProtectedRoute adminCap="roles">
          <RolesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/pages">
        <ProtectedRoute adminCap="pages">
          <PagesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/events">
        <ProtectedRoute adminCap="events">
          <EventsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/modules">
        <ProtectedRoute adminCap="modules">
          <ModulesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/column-groups">
        <ProtectedRoute adminCap="columnGroups">
          <ColumnGroupsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/tags">
        <ProtectedRoute adminCap="tags">
          <TagsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/ai-agents">
        <ProtectedRoute adminCap="modules">
          <AiAgentsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/google-drive">
        <ProtectedRoute adminCap="googleDrive">
          <GoogleDrivePage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/card-templates/:id">
        <ProtectedRoute adminCap="cardTemplates">
          <CardTemplatesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/card-templates">
        <ProtectedRoute adminCap="cardTemplates">
          <CardTemplatesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/documents">
        <ProtectedRoute adminCap="documentGeneration">
          <DocumentsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/import">
        <ProtectedRoute adminCap="dataImport">
          <ImportPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/file-trash">
        <ProtectedRoute superAdminOnly>
          <FileTrashPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/field-requests"><ProtectedRoute adminCap="fieldRequests"><FieldRequests /></ProtectedRoute></Route>
      <Route path="/admin/inbound-integrations/:id">
        <ProtectedRoute adminCap="inboundIntegrations">
          <InboundIntegrationWorkspacePage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/inbound-integrations">
        <ProtectedRoute adminCap="inboundIntegrations">
          <InboundIntegrationsListPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/fields">
        <ProtectedRoute adminCap="entities">
          <EntityFieldsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/statuses">
        <ProtectedRoute adminCap="entities">
          <EntityStatusesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/relations">
        <ProtectedRoute adminCap="entities">
          <EntityRelationsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/views">
        <ProtectedRoute adminCap="entities">
          <EntityViewsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/workflow">
        <ProtectedRoute adminCap="entities">
          <EntityWorkflowPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/automations">
        <ProtectedRoute adminCap="automations">
          <EntityAutomationsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/custom-filters">
        <ProtectedRoute adminCap="customFilters">
          <EntityCustomFiltersPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities/:entityId/records">
        <ProtectedRoute>
          <EntityRecordsPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/entities">
        <ProtectedRoute adminCap="entities">
          <EntitiesPage />
        </ProtectedRoute>
      </Route>

      <Route path="/admin/translations">
        <ProtectedRoute adminCap="translations">
          <TranslationsPage />
        </ProtectedRoute>
      </Route>

      <Route>
        <ProtectedRoute>
          <DynamicPage />
        </ProtectedRoute>
      </Route>
    </Switch>
  );
}

function RadixDirection({ children }: { children: React.ReactNode }) {
  const { lang } = useLang();
  return <DirectionProvider dir={dirFor(lang)}>{children}</DirectionProvider>;
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrandingFavicon />
      <AuthProvider>
        <I18nProvider>
          <RadixDirection>
            <TooltipProvider>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
                <Router />
              </WouterRouter>
              <Toaster />
            </TooltipProvider>
          </RadixDirection>
        </I18nProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}

export default App;
