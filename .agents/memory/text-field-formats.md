---
name: Text field formats
description: Order numbers remain text; bounded masks and legacy-value compatibility.
---

Order numbers remain text (prefixes and leading zeros matter), with configurable validation rather than a numeric field or automatic generator.

**Why:** a manager accidentally pasted a URL into an order number. The user requested universal field settings and actionable correction messages.

**How to apply:** validate server-side on value changes across write surfaces, and show guidance in the form. Unchanged legacy invalid values may survive unrelated edits; new or changed values must comply. Do not rewrite business identifiers automatically. Custom formats use bounded literal masks (# digit, A letter, * alphanumeric), not executable regular expressions, to avoid regex denial-of-service.
