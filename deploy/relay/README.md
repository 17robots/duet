# Self-Hosting Duet Online Relay

Run your own `duet.example.com` site so any browser, desktop, or phone can switch between all of your computers over HTTPS — even behind NAT or firewalls, without opening inbound ports on your dev boxes.

## 1. Build & copy the `duet` binary to your VPS

```bash
deck run release
scp build/duet root@your-vps:/opt/duet/duet
```

## 2. Install the systemd service & Caddy reverse proxy

```bash
sudo useradd -r -s /usr/sbin/nologin duet || true
sudo mkdir -p /opt/duet
sudo chown -R duet:duet /opt/duet

# Create the relay secret env file (required — relay fails closed if unset)
echo "DUET_RELAY_SECRET=$(openssl rand -hex 32)" | sudo tee /etc/duet-relay.env >/dev/null
sudo chmod 600 /etc/duet-relay.env

# By default `duet relay` binds 127.0.0.1:8443 (`--host` / `DUET_RELAY_HOST`, `--port`, `--secret` / `DUET_RELAY_SECRET`, `--web`).
# The sample systemd unit and Caddyfile below run it on 127.0.0.1:8787 behind Caddy HTTPS.
sudo cp deploy/relay/duet-relay.service /etc/systemd/system/duet-relay.service
sudo systemctl daemon-reload
sudo systemctl enable --now duet-relay.service

# Install Caddy, replace duet.example.com in Caddyfile, and reload
sudo cp deploy/relay/Caddyfile /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

## 3. Connect your computers

On each workstation running `duet serve`:

1. Open **Connect → Online Relay** (or click **`● Local ▾`** in the top bar → **Pair Machine / Online Relay…**).
2. Enable the outbound tunnel, enter your relay URL (`https://duet.example.com`), your `DUET_RELAY_SECRET` token, and a machine name (e.g. `arch-desktop`), then click **Save Relay**.
3. Visit `https://duet.example.com/m/arch-desktop/` from any browser or pair it in Duet Desktop / Duet Mobile (or run `duet pair` on the host to generate a pairing code from the terminal).
