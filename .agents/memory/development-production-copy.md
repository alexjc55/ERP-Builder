---
name: Safe development copy of production
description: User-approved isolation rules when restoring an external production dump into Replit.
---

Replit is a development copy used to discuss changes against realistic ERP data, not a second live production instance. The user authorized replacing its database from the supplied external-server dump with external actions disabled.

**Why:** A production copy can otherwise execute real automations, accept production integration keys, or modify shared Google Drive files.

**How to apply:** Preserve business records and scenario definitions, but do not reactivate imported automations, AI/inbound integration accounts or keys, guest links, or Drive credentials without explicit authorization. Revoke copied sessions; prevent pending deliveries from replaying. Keep a private, Git/deployment-excluded backup before replacement. SQL dumps contain file references, not the referenced uploaded files; missing local assets require a separate transfer. Never use this isolation procedure against the external production database.

**Google Sheets:** На рабочем сервере выгрузка в Google Таблицу уже настроена автоматизацией при создании изделия. В Replit её копия намеренно отключена.
**Why:** «чтоб не улетало с тестового сервера replit ничего в эту таблицу».
**How to apply:** Не включать при тестировании и не дублировать отправку из входящей интеграции. Не переносить отключённое состояние на рабочий сервер.
