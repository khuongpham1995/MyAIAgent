# Publishes the modular Host by default; PROJECT and APP_ASSEMBLY retain standalone build support.
FROM mcr.microsoft.com/dotnet/sdk:10.0 AS build
ARG PROJECT=src/Host/MyAIAgent.Host/MyAIAgent.Host.csproj
WORKDIR /source
COPY . .
RUN dotnet publish "$PROJECT" --configuration Release --output /app/publish

FROM mcr.microsoft.com/dotnet/aspnet:10.0
ARG APP_ASSEMBLY=MyAIAgent.Host.dll
ENV APP_ASSEMBLY=$APP_ASSEMBLY \
    ASPNETCORE_HTTP_PORTS=8080 \
    ASPNETCORE_ENVIRONMENT=Production
WORKDIR /app
COPY --from=build /app/publish .
USER $APP_UID
ENTRYPOINT ["sh", "-c", "exec dotnet \"$APP_ASSEMBLY\""]
