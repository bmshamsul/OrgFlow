"""Custom import-linter contract for module boundaries (module-architecture.md 3, rules 1 and 6).

For every module package ``<modules_package>.<key>``, code outside that package may import only
``<modules_package>.<key>.interface`` (or its submodules), and the root URLconf may import
``<modules_package>.<key>.urls`` to route requests. Imports of ``models``, ``services``,
``selectors``, ``api`` or any other internal module from outside the package break the contract.
"""

from grimp import ImportGraph
from importlinter import Contract, ContractCheck, fields, output


class ModuleInterfacesContract(Contract):
    type_name = "module_interfaces"

    modules_package = fields.StringField()
    root_urlconf = fields.StringField(required=False, default="")

    def check(self, graph: ImportGraph, verbose: bool) -> ContractCheck:
        root = str(self.modules_package)
        depth = root.count(".") + 1
        violations: list[dict[str, object]] = []
        for importer in sorted(graph.modules):
            for imported in sorted(graph.find_modules_directly_imported_by(importer)):
                if not imported.startswith(root + "."):
                    continue
                parts = imported.split(".")
                package = ".".join(parts[: depth + 1])
                if importer == package or importer.startswith(package + "."):
                    continue
                interface = package + ".interface"
                if imported == interface or imported.startswith(interface + "."):
                    continue
                root_urlconf = str(self.root_urlconf or "")
                if root_urlconf and importer == root_urlconf and imported == package + ".urls":
                    continue
                details = graph.get_import_details(importer=importer, imported=imported)
                lines = sorted({d["line_number"] for d in details})
                violations.append({"importer": importer, "imported": imported, "lines": lines})
        return ContractCheck(kept=not violations, metadata={"violations": violations})

    def render_broken_contract(self, check: ContractCheck) -> None:
        for violation in check.metadata["violations"]:
            lines = ", ".join(f"l.{n}" for n in violation["lines"])
            output.print_error(
                f"{violation['importer']} imports {violation['imported']} ({lines}); "
                "import the module's interface instead",
                bold=False,
            )
            output.new_line()
