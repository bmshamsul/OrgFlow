from orgflow.modules.modules.interface import FeatureSpec, ModuleManifest, PermissionSpec

# Messaging (Phase 7, MSG-01..05). One-to-one and group conversations between people of the
# organization. Phase 7 delivers messages by polling plus push (DR-16 working assumption): the
# clients ask for new messages, and a push (never carrying the text, BR-99) wakes the phone.
# Nobody, the Administrator included, reads a conversation they are not part of; moderation
# reaches only a message somebody reported.
MANIFEST = ModuleManifest(
    key="messaging",
    kind="optional",
    name="Messaging",
    description="One-to-one and group messages.",
    requires=("people",),
    optional=(),
    consumes={
        "files": ("messaging.attachment",),
        "notifications": (),
        "audit": (),
    },
    features=(
        FeatureSpec("direct", "Direct messages"),
        FeatureSpec("groups", "Group messages"),
    ),
    permissions=(
        PermissionSpec(
            "messaging.message.send",
            "Send and receive messages with people you can see in the directory or share a "
            "group with.",
            label="Send messages",
        ),
        PermissionSpec(
            "messaging.group.create",
            "Start group conversations.",
            label="Start group conversations",
        ),
        PermissionSpec(
            "messaging.admin.moderate",
            "Read and remove messages that people have reported (nothing else in "
            "conversations you are not part of).",
            sensitive=True,
            label="Moderate reported messages",
        ),
    ),
)
