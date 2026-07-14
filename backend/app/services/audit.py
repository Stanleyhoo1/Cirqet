"""Append-only admin audit recording.

A logging failure must never break the admin action being audited, so every
insert is wrapped — on error we log and roll back the audit write only.
"""
from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from app.models import AdminAuditLog

log = logging.getLogger(__name__)


def record_admin_action(
    db: Session,
    *,
    action: str,
    target_type: str | None = None,
    target_id: str | None = None,
    detail: dict | None = None,
    ip: str | None = None,
) -> None:
    try:
        db.add(
            AdminAuditLog(
                action=action,
                target_type=target_type,
                target_id=target_id,
                detail=detail,
                ip=ip,
            )
        )
        db.commit()
    except Exception:  # noqa: BLE001 — auditing must not break the action
        log.exception("audit record failed for action=%s", action)
        db.rollback()
