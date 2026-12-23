""""Meine Listen" of a Home Assistant user (2026-10-18).

A user sees the lists they created (``SharedList.created_by``) and the lists
they are linked to as a person (``SharedList.member_users``). Lists without a
creator (older ones, or created on the direct port) belong to nobody, so having
opened them (``ListBookmark``) still counts; otherwise users would lose them.
All of this lives on the server, so every device shows the same lists.
"""

import uuid
from datetime import datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

import models
import schemas


def can_manage(created_by: str | None, user_id: str) -> bool:
    """Whether the user may rename or delete a list with this creator."""
    return created_by is None or created_by == user_id


def visible_lists(db: Session, user_id: str) -> list[schemas.MyList]:
    """All lists of the user, most recently visited first."""
    visits = {
        bookmark.list_id: bookmark.last_visit
        for bookmark in db.scalars(
            select(models.ListBookmark).where(models.ListBookmark.user_id == user_id)
        )
    }
    rows = db.execute(
        select(
            models.SharedList.id,
            models.SharedList.title,
            models.SharedList.created_at,
            models.SharedList.member_users,
            models.SharedList.created_by,
        )
    )
    # Haushaltsgroesse (wenige Dutzend Listen): Filtern in Python statt
    # JSON-Abfrage, die zwischen PostgreSQL und SQLite (Tests) abweicht.
    found: list[tuple[datetime, schemas.MyList]] = []
    for list_id, title, created_at, member_users, created_by in rows:
        is_member = user_id in (member_users or {}).values()
        last_visit = visits.get(list_id)
        is_visible = is_member or (
            last_visit is not None if created_by is None else created_by == user_id
        )
        if not is_visible:
            continue
        found.append(
            (
                last_visit or created_at,
                schemas.MyList(
                    id=list_id,
                    title=title,
                    last_visit=last_visit,
                    is_member=is_member,
                    can_manage=can_manage(created_by, user_id),
                ),
            )
        )
    found.sort(key=lambda entry: entry[0], reverse=True)
    return [entry for _, entry in found]


def record_visit(db: Session, user_id: str, list_id: uuid.UUID) -> None:
    """Merkt die Liste mit Zeitstempel jetzt vor (legt den Eintrag ggf. an)."""
    now = datetime.now(timezone.utc)
    bookmark = db.get(models.ListBookmark, (user_id, list_id))
    if bookmark is None:
        db.add(models.ListBookmark(user_id=user_id, list_id=list_id, last_visit=now))
    else:
        bookmark.last_visit = now
    db.commit()


def forget(db: Session, user_id: str, list_id: uuid.UUID) -> None:
    """Nimmt die Liste aus „Meine Listen“ (die Liste selbst bleibt bestehen)."""
    bookmark = db.get(models.ListBookmark, (user_id, list_id))
    if bookmark is not None:
        db.delete(bookmark)
        db.commit()


def import_lists(db: Session, user_id: str, list_ids: list[uuid.UUID]) -> None:
    """Übernimmt die lokal gemerkten Listen eines Geräts.

    Unbekannte IDs (gelöschte Listen, Tippfehler) fallen still heraus.
    Bestehende Einträge behalten ihren Zeitstempel: das Gerät meldet seine
    Merkliste bei jedem Aufruf der Startseite erneut.
    """
    wanted = set(list_ids)
    if not wanted:
        return
    existing = set(
        db.scalars(
            select(models.SharedList.id).where(models.SharedList.id.in_(wanted))
        )
    )
    known = set(
        db.scalars(
            select(models.ListBookmark.list_id).where(
                models.ListBookmark.user_id == user_id
            )
        )
    )
    now = datetime.now(timezone.utc)
    for list_id in existing - known:
        db.add(models.ListBookmark(user_id=user_id, list_id=list_id, last_visit=now))
    db.commit()
