"""Printing platform service: one company-wide print design (logo, header, footer, colours, fonts,
paper, watermark) applied to every printable document of the consuming modules.

It has no business function of its own and holds no business data: a document is drawn by the
module that owns it, through ``printing.interface.render``, and the design page previews only
sample documents with invented data. For that reason ``printing.design.manage`` is an
installation-style configuration right and is on the Administrator baseline
(authorization-model.md, section 6a); the Administrator still sees no business data.
"""

from orgflow.modules.modules.interface import ModuleManifest, PermissionSpec

MANIFEST = ModuleManifest(
    key="printing",
    kind="platform",
    name="Printing",
    description="The company print design applied to quotations, invoices and payslips.",
    consumes={"files": ("printing.logo",), "audit": ()},
    permissions=(
        PermissionSpec(
            "printing.design.manage",
            "Change the print design: logo, header, footer, colours, fonts, paper and watermark.",
            category="management",
            label="Change print design",
        ),
    ),
)
