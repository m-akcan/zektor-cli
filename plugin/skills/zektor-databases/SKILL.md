---
name: zektor-databases
description: Use when the user wants a Postgres database to try something with and has none, or asks about the databases and caches on their Zektor.io account.
---

# Zektor databases

Use the `zektor` server's tools. If they aren't available, say that this plugin's server runs only where it can start a program on the user's computer.

## A trial database

`create_trial_database` is listed only when no access token is set. It needs no account.

1. Create the trial, then connect with the connection string it returns.
2. Give the user the claim link and both times: when connections stop and when the data is deleted. The link is shown once.

If the tool isn't listed, the user is signed in. Work with an existing instance, or send them to https://zektor.io/dashboard to create one.

## Connecting to Postgres

The server accepts only TLS connections. If a client reports that, add `sslmode=require` to the connection string.

The plugin has no tool that runs SQL. Use `psql`, or the Postgres client the user's project already has. If there is neither, offer to install one, such as `npm install pg`, and ask before you do.

## Databases on the account

- Find the instance with `list_instances`; the other tools take its id.
- Postgres passwords can't be read back. To connect, use `create_ephemeral_role`, which returns a login that expires.
- Passwords that a tool returns are now in the conversation. Put them in an environment file that git ignores, not in code.
- Ask the user before you change settings, end a connection, start or switch an import, or remove an extension or a branch.

## What costs money

This plugin can't create paid instances, change plans or grow storage. When the user needs that, tell them what to change and send them to https://zektor.io/dashboard.
