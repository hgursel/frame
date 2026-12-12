# Ubuntu deployment notes

Run Frame as a dedicated, non-root account. Node 24 and npm are required. Do not give this account passwordless sudo. Only grant the project files and network services it actually needs. Ordinary project chats include isolated file and shell tools. Review [workspace isolation](MULTIUSER.md#file-and-python-isolation) and network policy before creating accounts.

## Local access

Use `npm ci`, `npm run build`, and `npm start`. Keep the process running. The default origin is exactly `http://127.0.0.1:3000`; using `localhost` instead requires matching FRAME_ORIGIN because Host/Origin checks are strict.

For an SSH tunnel from your workstation:

```bash
ssh -L 3000:127.0.0.1:3000 frame-server
```

Then browse to `http://127.0.0.1:3000`. The endpoint configured in Frame is resolved from the server, not the workstation.

## Service example

`deploy/frame.service` is a template, not an installer. It assumes source/build artifacts in `/opt/frame`, an existing `frame` user/group, and Node at `/usr/bin/node`. Adjust those paths explicitly. The unit uses `StateDirectory=frame` for `/var/lib/frame` and must have read access to the application.

On first startup, an administrator with access to the service journal can retrieve the bootstrap token. Journal access must remain restricted. The bootstrap token is only for initial setup. Signed-in users can change their password under **Settings → Account**. Administrators can issue a temporary password under **Admin → Users**.

## Direct LAN access

For a trusted LAN, edit the `.env` in the Frame checkout (replace the address with the Ubuntu server's private IPv4 address, visible in `hostname -I`):

```dotenv
FRAME_HOST=0.0.0.0
FRAME_PORT=3000
FRAME_ORIGIN=http://192.168.1.50:3000
FRAME_ALLOW_HTTP_LAN=true
```

Run `npm run build`, restart `npm start`, and open **http://192.168.1.50:3000** from either computer. Use this same address on the server too: Host and Origin checks deliberately accept only the configured address. `0.0.0.0` is a listen address, not a browser URL. To listen on only one interface, set `FRAME_HOST` to that private IPv4 instead. A DHCP reservation keeps the address stable.

Use separate Frame accounts for each person. HTTP sends passwords, sessions and conversation data without encryption. Use HTTPS for organizational deployments. Keep the Frame port off the public Internet. Limit access to each configured model endpoint to the hosts that need it. For a model on the same machine, prefer loopback.

If Ubuntu's firewall is enabled, allow TCP 3000 only from your actual LAN subnet. For example, `sudo ufw allow from 192.168.1.0/24 to any port 3000 proto tcp` applies only to that example subnet. No firewall rules are changed by Frame.

**systemd:** the supplied service sets its own environment and does not load `.env`. Use `sudo systemctl edit frame` with your real address:

```ini
[Service]
Environment=FRAME_HOST=0.0.0.0
Environment=FRAME_PORT=3000
Environment=FRAME_ORIGIN=http://192.168.1.50:3000
Environment=FRAME_ALLOW_HTTP_LAN=true
```

Then run `sudo systemctl daemon-reload` and `sudo systemctl restart frame`. A non-loopback bind requires an explicit origin. Direct HTTP accepts private IPv4 origins only; internal DNS names require HTTPS.

## HTTPS LAN access

Keep Frame on loopback and put an HTTPS reverse proxy in front. Set `FRAME_ORIGIN=https://frame.example.internal` to your real origin. Preserve that Host header; do not replace it with `127.0.0.1`. Forward SSE without buffering. Frame’s password authentication remains required; Frame enforces owner-only project access; a reverse proxy does not replace its account checks.

An illustrative Caddy block:

```caddyfile
frame.example.internal {
    tls internal
    reverse_proxy 127.0.0.1:3000 {
        flush_interval -1
    }
}
```

Replace the example name, arrange DNS, and deploy your organization’s trusted TLS certificate or trust the appropriate internal CA. Do not deploy the literal example as-is. Keep Frame on your internal network.

## Backups

Stop Frame cleanly before backing up the entire configured data directory. Include SQLite plus any WAL/SHM files that remain, settings.json, all Pi sessions, project folders, and agent data. Restore as a unit while the service is stopped, preserving restrictive ownership/permissions. Protect backups as secrets because they contain endpoint tokens and conversation data. Do not commit them to Git.

## Dependencies and updates

The lockfile pins application dependencies. Installing/building requires package-registry access; running against a local model does not require cloud model APIs. Changes to SDK versions must pass the mock integration suite and an acceptance test with your configured model server. Install Python document tools under **Admin → Skills → Document tools** or with `npm run python:setup`. Ubuntu needs `python3-venv`. Frame loads skills from configured folders and does not run their installation steps. Configure [MCP servers](../README.md#connect-microsoft-learn-or-another-mcp-server) separately. Check which destinations may receive tool arguments before enabling an integration.

For an upgrade, stop Frame, back up its data directory, check out the chosen release, run `npm ci` and `npm run build`, then restart. Keep the repository’s `python/` folder alongside the compiled application for document processing.

Frame uses bubblewrap for file and shell tools. Commands can write to the conversation output directory and read selected references. They retain network access. Apply outbound network restrictions at the host or network layer when deploying in a restricted environment.

## Image message limits

Chat image messages can be up to 12 MiB including JSON/base64 overhead (up to 8 MiB of encoded image files in total). If using a reverse proxy, allow at least 12 MiB request bodies for the messages endpoint; for nginx, use `client_max_body_size 12m;` in the relevant server/location. Images are served through authenticated conversation URLs with `Cache-Control: no-store`. Frame does not configure the model engine: enable image input only when the chosen backend supports vision.

## Multiuser upgrade

Back up the complete data directory while Frame is stopped, then follow [account migration and isolation checks](MULTIUSER.md). File/Python tools require bubblewrap and permitted Linux user namespaces.
