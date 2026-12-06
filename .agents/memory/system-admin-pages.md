---
name: System administrative pages
description: Administrative menu identity and allowed customization.
---
Administrative pages and their group must stay reachable: users may customize names, descriptions, icons, order and default expansion, but cannot delete, disable, repurpose or move them. Role permissions, not page activation, determine access.

**Why:** The user pointed out that deleting administration removes the UI needed to restore it, and approved protecting it while retaining menu customization.

**How to apply:** New administrative page seeds/migrations must mark system identity explicitly. Never infer protection from a translated name; route-based recognition is only for migration of legacy rows. No writable API may remove that identity or bind a business entity to these pages.
**Rule:** To declutter the menu, use the page flag "Не показывать в меню" (hide_in_menu), never deactivation, for pages that are an entity's home page.

**Why:** Record access (cards, related positions, transfers) is resolved through active pages the role can see; deactivating a technical CRM page (КП, позиции, контакты, заказы) would break those flows. The user wants CRM to show only Маркетинг, Отдел продаж, Отдел контрактования, Замеры и проектирование, Каталог (2026-12-06).

**How to apply:** Hidden pages stay active and keep their permissions; only the sidebar skips them. Admins reach them from the Pages admin list.
