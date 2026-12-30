# Accounts — Meraki by Saima (Website)

Which account each service uses for this project. Check this before running any command that
links, deploys, provisions or changes settings.

| Service | Account | How to use it |
|---|---|---|
| GitHub | `sharimsohail1-lab` | Repo: `github.com/sharimsohail1-lab/Meraki-Website`. This is the machine's default `gh`/git login. |
| Vercel | `sharimsohail1-lab`, team **Meraki by Sam** (`meraki-by-sam`) | Use the default `vercel` login, with no `--global-config` flag. |
| Zoho Mail (inbox `hello@merakibysaima.com`) | The owner's `sharimsohail1` account, free plan | The login is in the owner's password store, never here. Its MX, SPF and DKIM records are on the domain itself. |
| Resend (sends from `mail.merakibysaima.com`) | Shared with the owner's other business, free plan | Its records are under `mail`. The key can only send, and only from there. |

DNS is at Vercel (`vercel dns ls merakibysaima.com`).

## Vercel rules
- Never pass `--global-config ~/.config/vercel-relay959` here. That login is the **Relay**
  account (`sohailsharim959-8775`) and can't see the Meraki team.
- Deploys, env vars and previews belong to the `meraki-by-sam` team.
