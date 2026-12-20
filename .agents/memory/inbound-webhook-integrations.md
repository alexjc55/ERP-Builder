---
name: Inbound webhook integrations
description: Durable security, execution, matching, and concurrency rules for generic external-system ingestion.
---

**Rule:** Removing an integration retires its technical account from the users list but retains its database identity for audit/delivery attribution. This applies retrospectively to already-deleted integrations. Business/guest users created by its mappings are independent and must remain.

**Why:** A blocked service account continuing to appear as an ordinary manageable user is misleading; physically deleting it can break historical attribution. Restoring login or changing its roles independently also desynchronizes it from its owner.

**How to apply:** Delete through the owning module, revoke access and invalidate caches, hide only identities linked to deleted integrations in both list and count. Explain standalone deletion failures in the UI; never delete the integration's created customers as cleanup.
# Inbound webhook integrations

**Rule:** Treat every integration as a passwordless technical user with one or more existing roles. Mapping configuration may narrow those permissions but must never widen record, row, field, page, or relation access.

**Why:** External systems act inside the same ERP security model as interactive users; a separate privileged import path would make the configured role misleading and create data leaks.

**How to apply:** Re-apply the full role union and all write/read boundaries at execution time. Inline customer creation is allowed only through an editable `user` field with `allowCreate`, uses an administrator-fixed guest role (no administrative or record-write rights), and never accepts a role or password from payload data.

**Rule:** Block legacy integrations until their safety settings are corrected; do not grandfather administrative technical roles or missing event allowlists. No IP allowlist.

**Why:** The user explicitly approved fail-closed interruption of existing integrations after an intrusion. They pointed out that a compromised authorized sender defeats IP restrictions.

**How to apply:** Show actionable blocking reasons, preserve historical deliveries, and require explicit republishing with allowed business events. “Guest” must be constrained by capabilities, not a renameable role label. A valid webhook key still authorizes the permitted scenario; do not claim event-name checks authenticate the business event or protect a fully compromised ERP server.

**Rule:** Receipt idempotency and business execution atomicity are separate boundaries. The event ID plus payload hash deduplicates receipt; all mapped writes, audit rows, versions, links, and the terminal delivery status commit in one transaction.

**Deletion policy:** Remove deleted integrations from the operational workspace, but retain delivery/audit evidence and business records. Disabling is reversible; deleting must not be reversible through the active toggle.

**Why:** An incident investigation relies on retained history, while reporting an integration as deleted but leaving it in the working list misleads the administrator.

**How to apply:** Block execution and revival, not merely hide a card. Do not retroactively treat all disabled integrations as deleted: earlier deletion requests and intentional disabling were indistinguishable.

**Why:** Marking a delivery complete after committing business rows leaves a crash window where recovery repeats already committed work.

**How to apply:** Keep step logs and `completed` in the business transaction. Emit best-effort system events only after commit. Failed and dry-run transactions must not emit mutation events.

**Rule:** Every delivery acquires globally named, sorted target locks before executing steps; lock names must not include the integration ID. Relation rows are locked in sorted order before record rows.

**Why:** Different integrations can target the same ERP identity, and per-integration locks permit duplicate customers/orders. Late relation locks can deadlock against interactive relation writers.

**How to apply:** Serialize shared entity/page/user targets across all integrations, acquire configured relation locks before records, and lock linked records in stable numeric order. The delivery row remains locked through commit so stale recovery cannot execute a long-running delivery twice.

**Rule:** Mapping versions are immutable drafts; test and publish always operate on the exact version just saved.

**Why:** Publishing a previously loaded “latest” version can silently activate stale rules after a save.

**How to apply:** Save → use the returned version ID for dry-run/publish. A live delivery stores its chosen published version so later mapping edits cannot change in-flight behavior.

**Rule:** Matching an existing target must finish before any external-file materialization. A skipped update has zero download/Drive effects; files may target entity file fields only, and their folder always comes from the field's managed-Drive configuration.

**Why:** Uploading before `updateOnMatch` is known creates orphaned files, while mapping-supplied folders would bypass administrator ownership and naming policy.

**How to apply:** Validate file destinations first, match and early-return second, then resolve names from final merged values and upload. Cleanup app-owned uploads only for pre-commit failures; never trash after a successful database commit.

**Rule:** Inbound file URLs use HTTPS with a DNS answer pinned into the TLS connection, public-address-only egress, per-redirect revalidation, an absolute whole-download deadline, and a streamed size cap.

**Why:** DNS-check-then-fetch is vulnerable to rebinding, and inactivity timeouts allow a trickle response to hold the business transaction indefinitely.

**How to apply:** Fail closed on non-public or unsupported address families, preserve the original hostname for SNI/certificate validation, and share the one deadline across DNS, redirects, connect, and body transfer.

**Rule:** Finding an existing user is independent of whether the selected user field permits inline creation; `allowCreate` and role/field/email restrictions apply only after all find strategies miss.

**Why:** Disabling user creation must not make existing linked users undiscoverable.

**Rule:** Drive configuration presence and verified health must remain separate; failed unattended deliveries need administrator-visible warnings outside settings.

**Why:** A stored refresh token previously displayed as connected even when Google rejected refresh, hiding failures of automatically submitted orders. `invalid_grant` alone does not identify the underlying reason for revocation.

**How to apply:** Preserve configured-but-unverified upload readiness, sanitize provider errors, and never silently omit failed files or automatically replay deliveries as part of health recovery.

**How to apply:** Run system-ID and profile-field matches first. Enter the guarded creation path only for a create/upsert operation with no match.
**Rule:** The deleted-integration guard is a prefix `use` on `/inbound-integrations/:id`; it must pass through non-numeric segments (named collection routes such as sample analysis).
**Why:** It once answered «Invalid id» to JSON analysis, making the whole setup screen unusable without a clear reason.
**How to apply:** Any new named route under this prefix relies on the numeric-only check; show server `error` + `details` in every toast on the setup screen.

**Rule:** «from CRM» должен создавать изделие как менеджер на странице «Управление проектами» (производственные изделия, не доска CRM), со всеми обязательными полями, клиентом, проектом и заказом. В ERP «никаких Файлы заказа»: только отдельные поля соответствующих типов документов, включая замер. Множественные документы остаются в CRM.
**Why:** Общее поле избыточно и дублирует отдельные поля производственного заказа.
**How to apply:** Не добавлять общее поле даже ради внешней интеграции. Проверять связность клиента, проекта и заказа так же, как в карточке. Не перезаписывать имеющийся заказ при добавлении изделия. Не принимать ID клиента внешней системы за ID пользователя ERP без подтверждения, что нумерация общая.

**Название изделия из CRM:** для каждой позиции — название, затем пробел и location этой позиции в скобках, без пустых скобок. **Why:** расположение нужно видеть в названии изделия на «Управлении проектами».

**Повтор изделий from CRM:** «если заказ номер тот же» и совпадает название с location в скобках, пропустить без изменения записи и продолжить остальные позиции.
**Why:** Для изделий выбран режим «только создание»; цена и количество не являются признаками нового изделия.
**How to apply:** Проверять полное итоговое название в пределах связанного заказа, в том числе внутри одного массива, не объединять разные расположения и разные заказы.

**Выбор документов from CRM:** «Самый новый по дате» для каждого типа по `creation`, а не первый файл в массиве.
**Why:** Порядок файлов у отправителя не гарантирован; для производства важна актуальная редакция документа.
**How to apply:** При переносе настроек на внешний сервер сохранить правило по каждому типу. При отсутствии или ошибке даты не подменять новой редакцией первый попавшийся файл.

**КП во внешнем заказе:** пользователь хочет в комментарии ERP ровно номер КП (с ведущими нулями), затем full_url неподписанного и подписанного КП, каждое с новой строки без подписей.
**Why:** у Order номер КП отличается от номера заказа, а у Upsale совпадает. Файлы приходят в разном порядке.
**How to apply:** сохранять один сценарий с выбором по trigger_doctype, не подставлять номер обычного заказа вместо отсутствующего КП. Ссылки — текст, не дополнительные файлы ERP.

**Optional documents:** Отсутствие необязательного файла или подходящего тега в JSON — нормальная доставка, а не предупреждение.
**Why:** Владелец отличает отсутствие документа у отправителя от ошибки получения переданного документа.
**How to apply:** Не скрывать проблемы переданных ссылок. Учитывать и требование интеграции, и обязательность ERP. Прошлые ошибки показывать отдельно от результата повторной попытки.

**Optional users:** Для проектировщика и производителя в from CRM пропускать поиск без предупреждения, только если нет данных по всем вариантам поиска и поле ERP необязательное.
**Why:** Отсутствие назначения допустимо, а переданный, но неизвестный сотрудник требует разбирательства.
**How to apply:** Сверять обязательность поля именно у целевой сущности; она может отличаться у заказа и изделия. Не очищать существующее назначение при пропуске.
