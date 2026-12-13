"""Envoi d'e-mails (SMTP). En test, les messages sont capturés dans `outbox`."""

import asyncio
import logging
import smtplib
from email.message import EmailMessage

from app.core.config import get_settings

log = logging.getLogger("examsafe.mail")
outbox: list[EmailMessage] = []


def _send_sync(msg: EmailMessage) -> None:
    s = get_settings()
    with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=10) as smtp:
        if s.smtp_user:
            smtp.starttls()
            smtp.login(s.smtp_user, s.smtp_password.get_secret_value())
        smtp.send_message(msg)


async def send_mail(to: str, subject: str, body: str) -> None:
    s = get_settings()
    msg = EmailMessage()
    msg["From"] = s.mail_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)
    if s.env == "test":
        outbox.append(msg)
        return
    try:
        await asyncio.to_thread(_send_sync, msg)
    except OSError:
        # L'échec d'envoi ne doit pas révéler d'information au client ni casser la requête.
        log.exception("Échec d'envoi d'e-mail à %s", to)
