package ua.cdu.edu.fotius.fspm.valorant.rank.infrastructure.rest;

import io.micronaut.http.annotation.Controller;
import io.micronaut.http.annotation.Get;
import io.micronaut.serde.annotation.Serdeable;

/**
 * Liveness probe: {@code GET /api/v1/health} (see open-api/openapi.yaml).
 *
 * <p>rank-calculator-service is stateless (no database, no authentication), so a 200 response
 * simply proves that the JVM is up and the HTTP server accepts requests.
 * The path intentionally matches the other services; the business endpoint stays under
 * {@code /internal/v1}.</p>
 */
@Controller("/api/v1/health")
public class HealthController {

    @Serdeable
    public record HealthDto(String status, String service) {}

    @Get
    public HealthDto health() {
        return new HealthDto("UP", "rank-calculator-service");
    }
}
