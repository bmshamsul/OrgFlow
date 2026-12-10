from boundary_fixture.pkg_b import models  # deliberate violation: reaches into another module's models

USES = models.VALUE
