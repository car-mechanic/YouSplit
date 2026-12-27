import logging
import uuid
from datetime import date, datetime, timezone

from fastapi import (
    APIRouter,
    Depends,
    File,
    HTTPException,
    Query,
    Response,
    UploadFile,
    status,
)
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from sqlalchemy.orm import Session

import bank_statement
import category_rules
import duplicates
import models
import my_lists
import schemas
from body_limit import too_large_message
from currency import ExchangeRateError, get_exchange_rate
from database import get_db
from ha_identity import HaUser, current_user
from settlement import calculate_settlement, collect_persons
from splits import fair_split

router = APIRouter(prefix="/lists", tags=["lists"])

logger = logging.getLogger("yousplit.lists")

DUPLICATE_MESSAGE = (
    "Eine Ausgabe mit diesem Betrag am selben Tag existiert bereits."
)


def _utc_today() -> date:
    """Heutiges Datum in UTC — der Vergleichstag der Duplikats-Pruefung, wenn
    kein Ausgabedatum angegeben wurde."""
    return datetime.now(timezone.utc).date()


# ---------- Duplikats-Pruefung ----------

def _find_duplicate(
    db: Session,
    list_id: uuid.UUID,
    amount: float,
    on_date: date,
    title: str | None = None,
) -> models.Expense | None:
    """Sucht in der Liste eine Ausgabe mit gleichem Betrag am ``on_date``.

    Wird ``title`` (das Geschaeft) uebergeben, muss auch dieses uebereinstimmen
    (unscharf, siehe ``duplicates.shops_match``). Ohne ``title`` (so aktuell bei
    jeder Eingabe) zaehlen nur Betrag und Datum. Der Titel-Vergleich ist fuer
    ein spaeteres Scan-Konzept vorbereitet.

    Als Datum eines bestehenden Eintrags gilt sein Ausgabedatum
    (``receipt_date``), falls vorhanden — sonst ersatzweise das Anlagedatum
    (``created_at``). Betraege werden auf Cent gerundet
    verglichen, damit Fliesskomma-Ungenauigkeiten (24.50 vs. 24.499999) das
    Duplikat nicht verfehlen.
    """
    candidates = (
        db.query(models.Expense)
        .filter(models.Expense.list_id == list_id)
        .all()
    )
    for expense in candidates:
        existing_date = expense.receipt_date or expense.created_at.date()
        if round(expense.amount, 2) != round(amount, 2):
            continue
        if existing_date != on_date:
            continue
        if title is not None and not duplicates.shops_match(expense.title, title):
            continue
        return expense
    return None


def _duplicate_response() -> JSONResponse:
    """409-Antwort bei erkanntem Duplikat (manuelles Anlegen).

    Das Frontend hat die Werte bereits und fragt den Nutzer, ob er trotzdem
    speichern will.
    """
    return JSONResponse(
        status_code=status.HTTP_409_CONFLICT, content={"detail": DUPLICATE_MESSAGE}
    )


def _get_list_or_404(db: Session, list_id: uuid.UUID) -> models.SharedList:
    shared_list = db.get(models.SharedList, list_id)
    if shared_list is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Liste nicht gefunden"
        )
    return shared_list


def _ensure_can_manage(shared_list: models.SharedList, user: HaUser | None) -> None:
    """403 if a Home Assistant user renames or deletes somebody else's list.

    Without a user (direct port) there is no account to check, so everybody who
    knows the share link keeps full access there.
    """
    if user is not None and not my_lists.can_manage(shared_list.created_by, user.id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Nur wer die Liste erstellt hat, kann sie umbenennen oder löschen.",
        )


def _get_expense_or_404(
    db: Session, list_id: uuid.UUID, expense_id: uuid.UUID
) -> models.Expense:
    """Laedt eine Ausgabe und stellt sicher, dass sie zur Liste gehoert (sonst 404)."""
    expense = db.get(models.Expense, expense_id)
    if expense is None or expense.list_id != list_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Ausgabe nicht gefunden"
        )
    return expense


# ---------- Uploads ----------

def _ensure_max_size(data: bytes, max_bytes: int, label: str) -> None:
    """Rejects a file above the exact limit with 413.

    ``body_limit`` already stopped much larger requests while reading them. It
    only sees the whole request, so it leaves some room for the multipart frame.
    """
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail=too_large_message(label, max_bytes),
        )


# ---------- Wechselkurs (Multi-Currency) ----------

async def _rate_or_502(currency: str) -> float:
    """Ermittelt den Tageskurs (EUR je Einheit ``currency``) und uebersetzt einen
    Ausfall der Kurs-API in HTTP 502.

    Bewusst kein stiller Fallback auf 1.0: ein falscher Kurs wuerde die
    EUR-Salden verfaelschen. Fuer EUR liefert ``get_exchange_rate`` ohne API-Aufruf
    direkt 1.0.
    """
    try:
        return await get_exchange_rate(currency)
    except ExchangeRateError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)
        ) from exc


# The two dependencies below run before the endpoint touches the database. The
# rate lookup may take seconds; a connection held meanwhile is missing from the
# pool for everybody else. They are the only async part, the endpoints are plain
# ``def`` so that waiting for a connection never blocks the event loop.

async def _rate_for_new_expense(payload: schemas.ExpenseCreate) -> float:
    return await _rate_or_502(payload.currency)


async def _rate_for_update(
    list_id: uuid.UUID,
    expense_id: uuid.UUID,
    payload: schemas.ExpenseUpdate,
    db: Session = Depends(get_db),
) -> float:
    """Rate that belongs to ``payload.currency``: the stored one while the
    currency stays the same, otherwise today's."""

    def stored_rate() -> float | None:
        expense = _get_expense_or_404(db, list_id, expense_id)
        rate = expense.exchange_rate if expense.currency == payload.currency else None
        # Hands the connection back; the endpoint checks out its own later
        db.close()
        return rate

    rate = await run_in_threadpool(stored_rate)
    return rate if rate is not None else await _rate_or_502(payload.currency)


# ---------- Listen ----------

@router.post(
    "",
    response_model=schemas.SharedListResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_list(
    payload: schemas.SharedListCreate,
    user: HaUser | None = Depends(current_user),
    db: Session = Depends(get_db),
) -> models.SharedList:
    """Creates a new shared list. Its UUID doubles as the share link."""
    new_list = models.SharedList(
        title=payload.title, created_by=user.id if user else None
    )
    db.add(new_list)
    db.commit()
    db.refresh(new_list)
    return new_list


@router.get("/{list_id}", response_model=schemas.SharedListResponse)
def get_list(
    list_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> models.SharedList:
    """Laedt eine Liste inklusive aller Ausgaben (404, wenn UUID unbekannt)."""
    return _get_list_or_404(db, list_id)


@router.patch("/{list_id}", response_model=schemas.SharedListResponse)
def rename_list(
    list_id: uuid.UUID,
    payload: schemas.SharedListUpdate,
    user: HaUser | None = Depends(current_user),
    db: Session = Depends(get_db),
) -> models.SharedList:
    """Renames a list (from the menu on the overview cards)."""
    shared_list = _get_list_or_404(db, list_id)
    _ensure_can_manage(shared_list, user)
    shared_list.title = payload.title
    db.commit()
    db.refresh(shared_list)
    return shared_list


@router.delete("/{list_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_list(
    list_id: uuid.UUID,
    user: HaUser | None = Depends(current_user),
    db: Session = Depends(get_db),
) -> Response:
    """Deletes a list with its expenses, category rules and bookmarks.

    Bookmarks are removed explicitly: the ``ON DELETE CASCADE`` only exists on
    PostgreSQL, SQLite (tests) does not enforce foreign keys by default.
    """
    shared_list = _get_list_or_404(db, list_id)
    _ensure_can_manage(shared_list, user)
    db.query(models.ListBookmark).filter(
        models.ListBookmark.list_id == list_id
    ).delete(synchronize_session=False)
    db.delete(shared_list)
    db.commit()
    logger.info("List %s deleted", list_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{list_id}/settlement", response_model=schemas.SettlementResponse)
def get_settlement(
    list_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> schemas.SettlementResponse:
    """Kassensturz fuer N Personen: wer schuldet wem wie viel (minimal)."""
    shared_list = _get_list_or_404(db, list_id)
    return calculate_settlement(shared_list.expenses, shared_list.members or [])


# ---------- Ausgaben ----------

@router.post(
    "/{list_id}/expenses",
    response_model=schemas.ExpenseResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_expense(
    list_id: uuid.UUID,
    payload: schemas.ExpenseCreate,
    force: bool = Query(
        default=False,
        description="Duplikats-Warnung uebergehen und trotzdem speichern",
    ),
    rate: float = Depends(_rate_for_new_expense),
    db: Session = Depends(get_db),
) -> models.Expense | JSONResponse:
    """Creates an expense by hand.

    Checks for a duplicate first (same amount on the same day) and answers 409,
    unless ``force=true``. The day compared is the given expense date, otherwise
    today. The day's exchange rate is stored along (EUR amount = amount *
    exchange_rate).
    """
    _get_list_or_404(db, list_id)

    on_date = payload.receipt_date or _utc_today()
    if not force and _find_duplicate(db, list_id, payload.amount, on_date) is not None:
        return _duplicate_response()

    expense = models.Expense(
        list_id=list_id, exchange_rate=rate, **payload.model_dump()
    )
    db.add(expense)
    db.commit()
    db.refresh(expense)
    return expense


@router.put(
    "/{list_id}/expenses/{expense_id}",
    response_model=schemas.ExpenseResponse,
)
def update_expense(
    list_id: uuid.UUID,
    expense_id: uuid.UUID,
    payload: schemas.ExpenseUpdate,
    rate: float = Depends(_rate_for_update),
    db: Session = Depends(get_db),
) -> models.Expense:
    """Aktualisiert eine Ausgabe vollstaendig (PUT, inkl. Datum & Waehrung)."""
    expense = _get_expense_or_404(db, list_id, expense_id)

    # Vollstaendige Aktualisierung der bearbeitbaren Felder. Die Duplikats-
    # Pruefung greift bewusst NUR beim Neuanlegen, nicht beim Bearbeiten.
    expense.title = payload.title
    expense.amount = payload.amount
    expense.payer_name = payload.payer_name
    expense.split_ratio = payload.split_ratio
    expense.category = payload.category
    expense.receipt_date = payload.receipt_date
    expense.currency = payload.currency
    # Always written together with the currency, even if it did not change:
    # another edit may have switched both since the rate was looked up.
    expense.exchange_rate = rate
    # Advanced Split: explizite Pro-Person-Aufteilung uebernehmen (oder loeschen)
    expense.splits = payload.splits

    db.commit()
    db.refresh(expense)
    return expense


@router.delete(
    "/{list_id}/expenses/{expense_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_expense(
    list_id: uuid.UUID,
    expense_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> Response:
    """Loescht eine Ausgabe (204 ohne Body)."""
    expense = _get_expense_or_404(db, list_id, expense_id)
    db.delete(expense)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------- Kontoauszug-Import (Epic 4.0 #3) ----------

# Generous (statements of a whole year), but limited. The frontend checks the
# same size before uploading (MAX_STATEMENT_BYTES in api.ts).
MAX_STATEMENT_BYTES = 15 * 1024 * 1024


@router.post(
    "/{list_id}/bank-statement/parse",
    response_model=schemas.BankStatementPreview,
)
def parse_bank_statement(
    list_id: uuid.UUID,
    statement: UploadFile = File(),
    db: Session = Depends(get_db),
) -> schemas.BankStatementPreview:
    """Liest einen Kontoauszug (PDF) und liefert die erkannten Buchungen als
    **Vorschau** — es wird nichts gespeichert und das PDF nicht aufbewahrt.

    Bewusst ``def`` (nicht ``async``): das PDF-Parsen ist CPU-gebunden und laeuft
    so im Threadpool, ohne den Event-Loop zu blockieren. Lebensmittel werden ueber
    die gelernten ``CategoryRule``-Stichwoerter der Liste (Vorrang) und die
    eingebaute Haendlerliste erkannt. Bereits vorhandene Ausgaben (gleicher Betrag
    am selben Tag) werden als ``duplicate`` markiert, damit ein erneuter Import
    desselben Auszugs nichts doppelt anlegt.
    """
    _get_list_or_404(db, list_id)

    data = statement.file.read(MAX_STATEMENT_BYTES + 1)
    _ensure_max_size(data, MAX_STATEMENT_BYTES, "Das PDF")
    # Magic Number statt nur Content-Type: Browser/Mobilgeraete setzen den Typ
    # nicht immer zuverlaessig.
    if not data.startswith(b"%PDF"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Bitte eine PDF-Datei hochladen.",
        )

    try:
        result = bank_statement.parse_statement(data)
    except bank_statement.StatementParseError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc

    rules = bank_statement.prepare_rules(category_rules.rule_pairs(db, list_id))
    existing_keys = {
        (round(expense.amount, 2), expense.receipt_date or expense.created_at.date())
        for expense in db.query(models.Expense)
        .filter(models.Expense.list_id == list_id)
        .all()
    }

    transactions: list[schemas.BankTransaction] = []
    for index, booking in enumerate(result.bookings):
        is_expense = booking.amount < 0
        classify = (
            bank_statement.classify if is_expense else category_rules.classify_income
        )
        classification = classify(booking.description, rules)
        # Income (refunds, salary) is never a grocery expense, not even if a
        # rule files it as food.
        is_food = classification.is_food and is_expense
        transactions.append(
            schemas.BankTransaction(
                index=index,
                booking_date=booking.booking_date,
                description=booking.description,
                amount=booking.amount,
                category=classification.category,
                label=classification.label,
                is_food=is_food,
                duplicate=is_expense
                and booking.booking_date is not None
                and (round(abs(booking.amount), 2), booking.booking_date)
                in existing_keys,
                sign_guessed=booking.sign_guessed,
                uncertain=category_rules.is_uncertain(booking, is_food, rules),
                own_description=booking.own_description,
            )
        )

    logger.info(
        "Kontoauszug gelesen (Liste %s): %d Buchungen, %d Lebensmittel",
        list_id,
        len(transactions),
        sum(1 for t in transactions if t.is_food),
    )
    return schemas.BankStatementPreview(
        transactions=transactions, warnings=result.warnings
    )


@router.post(
    "/{list_id}/bank-statement/classify",
    response_model=schemas.BankClassifyResponse,
)
def classify_bank_bookings(
    list_id: uuid.UUID,
    payload: schemas.BankClassifyRequest,
    db: Session = Depends(get_db),
) -> schemas.BankClassifyResponse:
    """Classify preview texts again with the list's current rules.

    Called after the user remembered a merchant: the PDF is not kept, so the
    preview sends its booking texts and gets the same result ``parse`` would
    give now. One source of truth for matching instead of a copy in the
    frontend. The texts carry no amount, so the caller says whether they are
    income; those follow the user's rules only and are never food.
    """
    _get_list_or_404(db, list_id)
    rules = bank_statement.prepare_rules(category_rules.rule_pairs(db, list_id))
    classify = (
        category_rules.classify_income if payload.income else bank_statement.classify
    )
    results = []
    for description in payload.descriptions:
        classification = classify(description, rules)
        results.append(
            schemas.BankClassification(
                category=classification.category,
                label=classification.label,
                is_food=classification.is_food and not payload.income,
            )
        )
    return schemas.BankClassifyResponse(results=results)


@router.post(
    "/{list_id}/bank-statement/import",
    response_model=schemas.BankImportResponse,
    status_code=status.HTTP_201_CREATED,
)
def import_bank_statement(
    list_id: uuid.UUID,
    payload: schemas.BankImportRequest,
    db: Session = Depends(get_db),
) -> schemas.BankImportResponse:
    """Legt die in der Vorschau bestaetigten Buchungen als **einzelne Ausgaben** an.

    Jede Buchung wird fair auf alle bekannten Personen der Liste plus den Zahler
    verteilt (``splits.fair_split``). Betraege sind EUR (Kurs
    1.0). Alles oder nichts: ein einziger Commit am Ende.
    """
    shared_list = _get_list_or_404(db, list_id)

    persons = collect_persons(
        db.query(models.Expense).filter(models.Expense.list_id == list_id).all(),
        shared_list.members or [],
    )
    if payload.payer_name not in persons:
        persons.append(payload.payer_name)

    total = 0.0
    for item in payload.items:
        splits = fair_split(item.amount, persons)
        payer_share = splits.get(payload.payer_name, 0.0)
        db.add(
            models.Expense(
                list_id=list_id,
                title=item.title,
                amount=item.amount,
                payer_name=payload.payer_name,
                split_ratio=payer_share / item.amount,
                category=item.category or payload.category,
                receipt_date=item.booking_date,
                currency="EUR",
                exchange_rate=1.0,
                splits=splits,
            )
        )
        total += item.amount
    db.commit()

    logger.info(
        "Kontoauszug-Import (Liste %s): %d Ausgaben, %.2f EUR, Zahler '%s'",
        list_id,
        len(payload.items),
        total,
        payload.payer_name,
    )
    return schemas.BankImportResponse(
        created=len(payload.items), total=round(total, 2)
    )


# ---------- Remembered merchants (category rules of the import) ----------

def _rule_error(exc: category_rules.RuleError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=str(exc))


@router.get(
    "/{list_id}/category-rules",
    response_model=list[schemas.CategoryRuleResponse],
)
def get_category_rules(
    list_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> list[models.CategoryRule]:
    """Remembered merchants of the list, sorted by keyword."""
    _get_list_or_404(db, list_id)
    return category_rules.list_rules(db, list_id)


@router.post(
    "/{list_id}/category-rules",
    response_model=schemas.CategoryRuleResponse,
    status_code=status.HTTP_201_CREATED,
)
def save_category_rule(
    list_id: uuid.UUID,
    payload: schemas.CategoryRuleCreate,
    response: Response,
    db: Session = Depends(get_db),
) -> models.CategoryRule:
    """Remember a merchant. The same keyword (after folding) updates the
    existing rule and answers 200 instead of 201."""
    _get_list_or_404(db, list_id)
    try:
        rule, created = category_rules.upsert_rule(
            db, list_id, payload.recipient_keyword, payload.category
        )
    except category_rules.RuleError as exc:
        raise _rule_error(exc) from exc
    if not created:
        response.status_code = status.HTTP_200_OK
    return rule


@router.delete(
    "/{list_id}/category-rules/{rule_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_category_rule(
    list_id: uuid.UUID,
    rule_id: uuid.UUID,
    db: Session = Depends(get_db),
) -> Response:
    """Forget a remembered merchant (404 if it belongs to another list)."""
    _get_list_or_404(db, list_id)
    try:
        category_rules.delete_rule(db, list_id, rule_id)
    except category_rules.RuleError as exc:
        raise _rule_error(exc) from exc
    return Response(status_code=status.HTTP_204_NO_CONTENT)
