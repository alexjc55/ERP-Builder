---
name: Order/project reparenting
description: Business rule for moving orders between projects and preserving item ownership.
---

Moving an ERP order to another project must move all its items to that project without detaching them from the order. The user explicitly confirmed this rule.

**Why:** asking users to clear the order/project relations creates an impossible workflow and risks losing the existing ERP hierarchy.

**How to apply:** use the configured single-choice dependent relations, not hardcoded ERP entity IDs. Validate the final dependency graph atomically, including client compatibility and access to changed records/fields. Multiple-selection lists are not ownership: never move their other members or clear them implicitly to force a transfer. Merging projects must validate the graph after all links have been repointed, not reject every configured dependency in advance.


«Ты можешь поменять клиента у проекта только, а в проект вложены все заказы а к заказам привязаны все изделия». Право согласования выдаётся отдельно через роль.

**Why:** Клиент заказа — проекция проекта, а не самостоятельный выбор. В заявке «оставить заказ» при смене проекта означает перенос всего заказа, а не перепривязку одной позиции.

**How to apply:** При смене клиента с сохранением проекта показывать влияние на заказы и изделия проекта, не записывать клиенту заказа отдельное значение. При выборе другого заказа менять принадлежность исходного изделия. Не снимать защиту глобально.

Отправка и согласование — независимые права ролей. Пользователь с обоими правами может одобрить собственную заявку.

**Why:** По решению владельца это контролируемый способ исправить защищённые данные, а не требование разделения обязанностей между двумя людьми.

**How to apply:** Не выдавать отправку автоматически всем редакторам и не требовать отдельного согласующего, если есть оба права.
