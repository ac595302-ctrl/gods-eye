# Report a security issue

If you find a way to open someone else's files, leak a key or run code through a story, please tell me privately so I can investigate before details spread.

- Use [GitHub's private report form](https://github.com/ac595302-ctrl/gods-eye/security/advisories/new) if **Report a vulnerability** is available for this repository.
- You can also reach me directly on [X](https://x.com/TheGods_Eye) or [LinkedIn](https://www.linkedin.com/in/alejandro-contreras-martinez-56348b430) through my [Linktree](https://linktr.ee/godseye.alco). Send a private message saying which feature is affected. We can arrange a private way to share the details.

Include the app version or commit, your operating system, what you expected and what happened. Use made-up records to reproduce it. Leave out passwords, keys, session links and private files. Please keep the details out of public issues and social posts.

Alejandro Contreras Martinez

## Scope

God's Eye is a local-first desktop and browser application. Its server listens on the loopback address of your
own computer. Reports that matter most:

- a way for a web page, a feed item, a file or a model answer to run code, read local files, or reach the
  loopback server from outside the app;
- a way to read or change the workspace without the desktop session token;
- credentials or private account content leaving the computer, appearing in logs, or reaching a model without
  the person's permission;
- a bypass of the address checks that keep server-side fetches away from private networks.

## Supported versions

Only the latest published release receives fixes.
