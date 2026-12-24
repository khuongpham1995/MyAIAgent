---
name: clean-architecture
description: >
  Clean Architecture patterns for the MyAIAgent solution. Covers layer
  responsibilities, dependency direction, DI registration, shared types,
  and how to add new features across all four layers for any of the four
  services (McpServer, Orchestrator, KernelMemory, Gateway).
  Load when: adding a new feature, refactoring layers, debugging a dependency
  issue, asked about project structure, or adding a new service module.
---

# Clean Architecture (MyAIAgent)

## Overview

Three business modules and the Gateway edge module retain their four layers. `src/Host/MyAIAgent.Host` is the single deployed composition root; the four standalone Presentation projects remain buildable for development. `MyAIAgent.Common.*` provides shared base types and infrastructure helpers.

```
Common.Domain ← Common.Application ← Common.Infrastructure
     ↑                  ↑                      ↑
[Svc].Domain      [Svc].Application      [Svc].Infrastructure ← [Svc].Presentation
```

**Dependency direction:** Domain ← Application ← Infrastructure ← Presentation. Never reverse.

Layer and cross-service boundary rules → `.agents/rules/dotnet/architecture.md`

## Layer Responsibilities

| Layer | Responsibility | Key types |
|---|---|---|
| Domain | Entities, domain value objects, constants. No application contracts. | `BaseEntity<TKey>` descendants, `*Constant` |
| Application | Business logic and ports for external dependencies. References Domain + Common.Application. | `IRequest<ResponseModel<T>>`, `IRequestHandler<,>`, `AbstractValidator<T>`, `interface I*Service` |
| Infrastructure | Adapts external systems to domain interfaces. | `*Service : I*Service, IScoped`, `TavilySearchClient`, `DbContext` |
| Presentation | Composition root + HTTP surface. | `Program.cs`, `McpTools/`, `Filters/` |

## Common Layer Contents

### `MyAIAgent.Common.Domain`
`Abstractions/BaseEntity<TKey>`, `Abstractions/AuditableEntity<TKey>`, `Abstractions/FullAuditableEntity<TKey>`, `ITransient`, `IScoped`, `ISingleton`. Keep application results and infrastructure configuration out of Domain.

### `MyAIAgent.Common.Application`
`Models/ResponseModel<T>`, `Models/ErrorResponseDto`, `Models/ErrorResponseExtensions`, and
`ValidationBehavior<TRequest, TResponse>` — validation failures throw `ValidationException`.

### `MyAIAgent.Common.Infrastructure`
`Configuration/ServiceAuthorizationModel`, `RetryExtension` (Polly), `GlobalExceptionHandler` (`IExceptionHandler`), `ExceptionHandlingExtension`, `CosmosDbExtension`, `AzureAppConfigurationExtension`

Do not duplicate any of these in service projects.

## DI Registration

Marker interfaces and manual registration exceptions → `.agents/rules/dotnet/di.md`

Each service has:
- `Application/IoCExtension.cs` — registers MediatR + FluentValidation + Scrutor scan; Mapster where mappings exist
- `Infrastructure/IoCExtension.cs` — registers SDK clients, HttpClients, DbContext

## Adding a Feature — Step by Step

```
1. Domain/Constants/     → add constants if needed
2. Domain/Entities/      → add an entity inheriting BaseEntity<TKey> if new data shape required
3. Application/Common/Interfaces/ → add a port if a handler needs an external dependency
4. Application/{Feature}/Commands/{RequestName}/ or Queries/{RequestName}/
   → add the request, handler and validator as separate files in one folder
5. Application/Common/Mappings/ → add a Mapster IRegister mapping for each application contract pair
6. Infrastructure/Services/ or Data/Repositories/ → implement new port from step 3
7. Presentation/         → add HTTP endpoint or [McpServerTool] method
8. Tests/                → add unit tests mirroring Application + Infrastructure structure
```

Mapper conventions → `.agents/rules/dotnet/mapping.md`
MCP tool registration → `.agents/rules/dotnet/mcp.md`
MediatR handler patterns → `.agents/skills/mediatr-cqrs/SKILL.md`

## Modular host

Only `src/Host/MyAIAgent.Host` may reference multiple module Presentation, Application and Infrastructure projects. It owns HTTP routing, authentication, Kestrel limits, shared MediatR behaviors and Mapster configuration. Host adapters implement Gateway ports and dispatch directly into module application boundaries. Module projects remain independent of sibling modules. Internal Orchestrator, KernelMemory and MCP HTTP routes are not mounted by the host.
