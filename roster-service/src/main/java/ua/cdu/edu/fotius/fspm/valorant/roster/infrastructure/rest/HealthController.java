package ua.cdu.edu.fotius.fspm.valorant.roster.infrastructure.rest;

import io.micronaut.http.HttpResponse;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.annotation.Controller;
import io.micronaut.http.annotation.Get;
import io.micronaut.scheduling.TaskExecutors;
import io.micronaut.scheduling.annotation.ExecuteOn;
import io.micronaut.serde.annotation.Serdeable;
import jakarta.inject.Inject;
import org.jdbi.v3.core.Jdbi;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * Liveness/readiness probe: {@code GET /api/v1/health} (see open-api/openapi.yaml).
 *
 * <p>Public endpoint — {@link JwtAuthenticationFilter} lets it through without a Bearer token,
 * so the frontend's {@code prewarmCloudServices()} and Cloud Run tooling can call it anonymously.</p>
 *
 * <p>Besides answering "the process is alive", it runs {@code SELECT 1} against PostgreSQL:
 * 200 means the service <em>and</em> its database connection are usable, 503 means the DB is unreachable.
 * The response never contains exception messages or stack traces.</p>
 */
@Controller("/api/v1/health")
public class HealthController {

    private static final Logger log = LoggerFactory.getLogger(HealthController.class);
    static final String SERVICE_NAME = "roster-service";

    private final Jdbi jdbi;

    @Inject
    public HealthController(Jdbi jdbi) {
        this.jdbi = jdbi;
    }

    @Serdeable
    public record HealthDto(String status, String service, String database) {}

    @ExecuteOn(TaskExecutors.BLOCKING)
    @Get
    public HttpResponse<HealthDto> health() {
        boolean dbUp = isDatabaseUp();
        if (dbUp) {
            return HttpResponse.ok(new HealthDto("UP", SERVICE_NAME, "UP"));
        }
        return HttpResponse.<HealthDto>status(HttpStatus.SERVICE_UNAVAILABLE)
            .body(new HealthDto("DOWN", SERVICE_NAME, "DOWN"));
    }

    private boolean isDatabaseUp() {
        try {
            Integer one = jdbi.withHandle(handle -> handle.createQuery("SELECT 1").mapTo(Integer.class).one());
            return one != null && one == 1;
        } catch (Exception e) {
            // Log only the exception type: connection errors may contain host names/URLs.
            log.warn("GET /api/v1/health - database check failed: {}", e.getClass().getSimpleName());
            return false;
        }
    }
}
