"""A small organization for authorization tests (authorization-model.md 5 worked examples).

Departments: Company > Engineering (Backend, Mobile), Finance, HR. Branches: HQ, Plant.
Employees: Alice (Engineering, HQ), Bob (HR, HQ), Carol (Backend, Plant; reports to Alice),
Dina (Mobile, HQ; reports to Carol), Fin (Finance, Plant). Users: alice, bob, carol, dina linked;
dan and fay are administrators without employees.
"""

from dataclasses import dataclass
from typing import Any

from orgflow.modules.accounts.authorization import administrator_role, forget, resolve
from orgflow.modules.accounts.models import (
    Permission,
    Role,
    RoleAssignmentTarget,
    RolePermission,
    User,
    UserRole,
)
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people


@dataclass
class World:
    departments: dict[str, Any]
    branches: dict[str, Any]
    employees: dict[str, Any]
    users: dict[str, User]

    def fresh(self, name: str) -> User:
        """A new instance (no per-request cache), as each HTTP request would load."""
        return User.objects.select_related("employee").get(pk=self.users[name].pk)

    def scope(self, name: str, code: str) -> Any:
        return resolve(self.fresh(name), code)


def build_world() -> World:
    d: dict[str, Any] = {}
    d["Company"] = org.create_department({"name": "Company"})
    d["Engineering"] = org.create_department({"name": "Engineering", "parent_id": d["Company"].pk})
    d["Backend"] = org.create_department({"name": "Backend", "parent_id": d["Engineering"].pk})
    d["Mobile"] = org.create_department({"name": "Mobile", "parent_id": d["Engineering"].pk})
    d["Finance"] = org.create_department({"name": "Finance", "parent_id": d["Company"].pk})
    d["HR"] = org.create_department({"name": "HR", "parent_id": d["Company"].pk})
    b = {"HQ": org.create_branch({"name": "HQ"}), "Plant": org.create_branch({"name": "Plant"})}

    def emp(code: str, name: str, dept: str, branch: str, manager: Any = None) -> Any:
        return people.create_employee(
            {
                "employee_code": code,
                "first_name": name,
                "department_id": d[dept].pk,
                "branch_id": b[branch].pk,
                "manager_id": manager.pk if manager else None,
            }
        )

    e: dict[str, Any] = {}
    e["alice"] = emp("E1", "Alice", "Engineering", "HQ")
    e["bob"] = emp("E2", "Bob", "HR", "HQ")
    e["carol"] = emp("E3", "Carol", "Backend", "Plant", e["alice"])
    e["dina"] = emp("E4", "Dina", "Mobile", "HQ", e["carol"])
    e["fin"] = emp("E5", "Fin", "Finance", "Plant")
    users: dict[str, User] = {}
    for name in ("alice", "bob", "carol", "dina"):
        users[name] = User.objects.create(
            email=f"{name}@example.invalid", password=hash_password("x" * 20), employee=e[name]
        )
    for name in ("dan", "fay"):
        users[name] = User.objects.create(
            email=f"{name}@example.invalid", password=hash_password("x" * 20)
        )
        UserRole.objects.create(user=users[name], role=administrator_role())
    return World(d, b, e, users)


def add_owner(email: str = "owen@example.invalid") -> User:
    """An account holding the built-in Owner level (the only one who gives sensitive rights)."""
    from orgflow.modules.accounts.authorization import owner_role

    user = User.objects.create(email=email, password=hash_password("x" * 20))
    UserRole.objects.create(user=user, role=owner_role())
    return user


def make_role(name: str, *grants: tuple[str, str]) -> Role:
    role = Role.objects.create(name=name)
    for code, scope in grants:
        RolePermission.objects.create(
            role=role, permission=Permission.objects.get(code=code), scope=scope
        )
    return role


def give(user: User, role: Role, *targets: tuple[str, Any, bool]) -> UserRole:
    assignment = UserRole.objects.create(user=user, role=role)
    for kind, obj, descendants in targets:
        RoleAssignmentTarget.objects.create(
            assignment=assignment,
            kind=kind,
            department=obj if kind == "department" else None,
            branch=obj if kind == "branch" else None,
            include_descendants=descendants,
        )
    forget(user)
    return assignment


def ids(*objs: Any) -> frozenset[Any]:
    return frozenset(o.pk for o in objs)
