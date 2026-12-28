# Zektor

Zektor.io runs managed Postgres, MariaDB and Valkey on Hetzner servers in Germany and Finland. This plugin lets your assistant create a trial database and work with the databases on your account.

## What it does

Without an access token, it can create a Postgres database that accepts connections for 60 minutes. You get a link to keep it, which works for 3 hours.

With an access token, it can list your instances, check storage, change Postgres settings, install extensions, look at live connections, create temporary logins and import a database from another Postgres host.

It can't create paid databases, change plans or grow storage. You do that in the [Zektor dashboard](https://zektor.io/dashboard). It can't delete an instance, except a branch.

## Install

In Claude Code:

```
/plugin install zektor --marketplace m-akcan/zektor-cli
```

It asks for an access token, which you create on zektor.io under Settings, Access tokens. Leave it empty to create trial databases only.

In Antigravity, run `npx zektor login` once to use your account, or skip it to create trial databases only.

## Try it

- Create a trial Postgres database and set up tables for a booking app.
- Which of my databases is closest to its storage limit?
- Show the queries running on my production database and tell me which one has run longest.

## What it runs and sends

The plugin runs the open source [`zektor`](https://www.npmjs.com/package/zektor) npm package on your computer, which needs Node 18 or newer. It sends requests to api.zektor.io. If you leave the token empty but have signed in with `zektor login`, it uses that login.

Some tools return a database password, which then becomes part of your conversation. When you import a database, Zektor connects to the other database with the connection string you give.

[Privacy policy](https://zektor.io/privacy) · [Report a problem](https://github.com/m-akcan/zektor-cli/issues)
