"""Tests for the creator of a list: who sees it under "Meine Listen" and who may
rename or delete it.

Run (in the backend folder; uses SQLite):

    python -m unittest discover -s tests -v
"""

import os
import sys
import tempfile
import unittest
import uuid

_DB_DIR = tempfile.mkdtemp(prefix="yousplit-test-")
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_DIR}/test.db"
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from fastapi import FastAPI  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import models  # noqa: E402
from database import Base, SessionLocal, engine  # noqa: E402
from ha_identity import INGRESS_PROXY_IP  # noqa: E402
from routers import lists, me, members  # noqa: E402

KEV = "a1" * 16
ANNA = "b2" * 16
TOM = "c3" * 16


def _as(user_id: str) -> dict[str, str]:
    return {"X-Remote-User-Id": user_id}


class ListOwnerTest(unittest.TestCase):
    def setUp(self) -> None:
        Base.metadata.drop_all(engine)
        Base.metadata.create_all(engine)
        app = FastAPI()
        for router in (lists.router, members.router, me.router):
            app.include_router(router, prefix="/api")
        self.ingress = TestClient(app, client=(INGRESS_PROXY_IP, 50000))
        self.direct = TestClient(app, client=("192.168.1.20", 50000))

        # Kev's list with Anna as a linked person; Tom has nothing to do with it
        created = self.ingress.post("/api/lists", json={"title": "WG"}, headers=_as(KEV))
        self.assertEqual(created.status_code, 201)
        self.url = f"/api/lists/{created.json()['id']}"
        self.list_id = created.json()["id"]
        self.ingress.put(
            f"{self.url}/members",
            json={"members": ["Kev", "Anna"], "member_users": {"Anna": ANNA}},
            headers=_as(KEV),
        )

    def visit(self, list_id: str, user_id: str) -> None:
        response = self.ingress.put(f"/api/me/lists/{list_id}", headers=_as(user_id))
        self.assertEqual(response.status_code, 204)

    def mine(self, user_id: str) -> dict[str, bool]:
        """Visible lists of the user as {id: can_manage}."""
        response = self.ingress.get("/api/me/lists", headers=_as(user_id))
        self.assertEqual(response.status_code, 200)
        return {item["id"]: item["can_manage"] for item in response.json()}

    def creator_of(self, list_id: str) -> str | None:
        with SessionLocal() as db:
            return db.get(models.SharedList, uuid.UUID(list_id)).created_by

    # ---------- Visibility ----------

    def test_creator_sees_list_without_opening_it(self) -> None:
        self.assertEqual(self.mine(KEV), {self.list_id: True})

    def test_linked_person_sees_list_but_cannot_manage_it(self) -> None:
        self.assertEqual(self.mine(ANNA), {self.list_id: False})

    def test_unlinked_person_no_longer_sees_opened_list(self) -> None:
        self.visit(self.list_id, ANNA)
        self.ingress.put(
            f"{self.url}/members", json={"members": ["Kev", "Anna"]}, headers=_as(KEV)
        )
        self.assertEqual(self.mine(ANNA), {})

    def test_stranger_does_not_see_opened_or_imported_list(self) -> None:
        self.visit(self.list_id, TOM)
        self.ingress.post(
            "/api/me/lists/import", json={"list_ids": [self.list_id]}, headers=_as(TOM)
        )
        self.assertEqual(self.mine(TOM), {})
        # Sharing by link still works for them
        self.assertEqual(self.ingress.get(self.url, headers=_as(TOM)).status_code, 200)

    # ---------- Rename / delete ----------

    def test_only_creator_can_rename_and_delete_via_ingress(self) -> None:
        for user_id in (ANNA, TOM):
            with self.subTest(user_id=user_id):
                renamed = self.ingress.patch(
                    self.url, json={"title": "X"}, headers=_as(user_id)
                )
                self.assertEqual(renamed.status_code, 403)
                deleted = self.ingress.delete(self.url, headers=_as(user_id))
                self.assertEqual(deleted.status_code, 403)
        self.assertEqual(self.direct.get(self.url).json()["title"], "WG")

        renamed = self.ingress.patch(self.url, json={"title": "Neu"}, headers=_as(KEV))
        self.assertEqual(renamed.json()["title"], "Neu")
        self.assertEqual(
            self.ingress.delete(self.url, headers=_as(KEV)).status_code, 204
        )

    # ---------- Lists without a creator ----------

    def test_list_without_creator_stays_open_to_everyone(self) -> None:
        list_id = self.direct.post("/api/lists", json={"title": "Alt"}).json()["id"]
        self.assertIsNone(self.creator_of(list_id))
        self.assertNotIn(list_id, self.mine(TOM))
        self.visit(list_id, TOM)
        self.assertEqual(self.mine(TOM), {list_id: True})
        url = f"/api/lists/{list_id}"
        renamed = self.ingress.patch(url, json={"title": "X"}, headers=_as(TOM))
        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(self.ingress.delete(url, headers=_as(ANNA)).status_code, 204)

    # ---------- Direct port ----------

    def test_direct_port_can_still_rename_and_delete(self) -> None:
        renamed = self.direct.patch(self.url, json={"title": "Neu"})
        self.assertEqual(renamed.status_code, 200)
        self.assertEqual(self.direct.delete(self.url).status_code, 204)

    def test_forged_header_on_direct_port_sets_no_creator(self) -> None:
        created = self.direct.post("/api/lists", json={"title": "X"}, headers=_as(KEV))
        self.assertIsNone(self.creator_of(created.json()["id"]))
        self.assertEqual(self.mine(KEV), {self.list_id: True})

    def test_creator_id_is_never_sent_to_clients(self) -> None:
        answers = [
            self.direct.get(self.url),
            self.ingress.get(self.url, headers=_as(ANNA)),
            self.ingress.get("/api/me/lists", headers=_as(ANNA)),
            self.direct.patch(self.url, json={"title": "Neu"}),
        ]
        for answer in answers:
            self.assertEqual(answer.status_code, 200)
            self.assertNotIn(KEV, answer.text)
            self.assertNotIn("created_by", answer.text)


if __name__ == "__main__":
    unittest.main()
