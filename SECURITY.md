# Security and privacy

CodePresenter runs Python locally with the permissions of the current operating system user. It is designed for a single trusted user. The local access checks do not isolate notebook code from your computer or from other local processes.

- Review notebooks, dependencies and generated code before executing them. Use a disposable virtual machine for unfamiliar code.
- Keep the service on the loopback interface. Do not expose it through a reverse proxy, shared tunnel or port forward.
- Keep API keys in a local `.env`. Never place private keys in browser settings, example notebooks, logs, issues or screenshots. An executed notebook can read files accessible to your user.
- Review any content sent to external AI or cloud services. Keep personal notebooks, uploads, recordings, and provider credentials out of version control.

## Report a security issue

Email [contact@lectiq.ai](mailto:contact@lectiq.ai) with **CodePresenter security report** in the subject. Keep sensitive details out of public issues and pull requests. Include a minimal example using synthetic data, the affected version, the expected behavior, and what happened. Omit credentials and personal data.

If you accidentally publish a credential, revoke or rotate it at the provider immediately. Send the maintainer the affected commit and file path privately so the exposure can be reviewed. Never send the key itself.
