```mermaid
flowchart TD
    A["Lorem ipsum (dolor sit amet)"] --> B["Consectetur adipiscing · elit, sed, do"]
    A --> C["Eiusmod tempor · incididunt, ut, labore"]
    A --> D["Magna aliqua · handle to position"]
```

```mermaid
flowchart TD
    A["Lorem ipsum (dolor sit amet)"] --> B["Consectetur[] · adipiscing elit"]
    A --> C["Sed do[] · eiusmod tempor"]
    A --> D["Incididunt[] · 48 bytes"]
    A --> E["Ut labore[] · et dolore magna"]
    A --> F["Pages of 256 · Aliqua"]
```

```mermaid
flowchart TD
    A["Lorem ipsum dolor sit amet"] --> B["Consectetur adipiscing elit sed do eiusmod"]
    B --> C["Tempor incididunt"]
    C --> D["Ut labore et dolore magna aliqua ut enim ad minim veniam"]
    D --> E["Quis nostrud exercitation"]
```

```mermaid
flowchart TD
    P["Lorem ipsum dolor sit amet"] --> Q(["Consectetur adipiscing elit sed do eiusmod tempor?"])
    Q -- No --> I["Incididunt ut labore"]
    Q -- Yes --> R(["Et dolore magna aliqua ut enim, ad minim veniam?"])
    R -- Yes --> V["Quis nostrud exercitation ullamco laboris"]
    R -- No --> S(["Nisi ut aliquip ex ea commodo?"])
    S -- Yes --> K["Duis aute irure dolor in reprehenderit"]
    S -- No --> T["Voluptate velit esse cillum dolore eu fugiat"]
```

```mermaid
flowchart TD
    A["Lorem ipsum (dolor)"] --> B["Consectetur (adipiscing)"]
    A --> C["Sed do (eiusmod A)"]
    A --> D["Tempor (eiusmod B)"]
    B -. "Incididunt ut labore" .-> C
    B -. "Incididunt ut labore" .-> D
```

```mermaid
flowchart TD
    A["Lorem ipsum dolor"] --> B["Consectetur"]
    B -- "Adipiscing" --> C["Sed do A"]
    B -- "Adipiscing" --> D["Eiusmod B"]
```

```mermaid
flowchart TD
    A["Lorem ipsum dolor sit amet consectetur"] --> B["Adipiscing elit sed do eiusmod tempor"]
    A --> C["Incididunt ut labore et dolore magna aliqua"]
    A --> D(["Ut enim ad minim veniam quis nostrud?"])
```
