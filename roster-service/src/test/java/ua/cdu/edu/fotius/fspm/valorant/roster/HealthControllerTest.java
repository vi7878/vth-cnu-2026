package ua.cdu.edu.fotius.fspm.valorant.roster;

import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.client.HttpClient;
import io.micronaut.http.client.annotation.Client;
import io.micronaut.http.client.exceptions.HttpClientResponseException;
import io.micronaut.test.extensions.junit5.annotation.MicronautTest;
import jakarta.inject.Inject;
import org.jdbi.v3.core.Jdbi;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import ua.cdu.edu.fotius.fspm.valorant.roster.infrastructure.rest.HealthController;

import static org.junit.jupiter.api.Assertions.*;

@MicronautTest
@DisplayName("GET /api/v1/health (roster-service)")
class HealthControllerTest {

    @Inject
    @Client("/")
    HttpClient client;

    @Test
    @DisplayName("GIVEN running service and DB WHEN health requested WITHOUT token THEN 200 OK, status UP, database UP")
    void healthReturns200WithoutAuthentication() {
        var res = client.toBlocking().exchange(HttpRequest.GET("/api/v1/health"), HealthController.HealthDto.class);

        assertEquals(HttpStatus.OK, res.getStatus());
        assertNotNull(res.body());
        assertEquals("UP", res.body().status());
        assertEquals("roster-service", res.body().service());
        assertEquals("UP", res.body().database());
    }

    @Test
    @DisplayName("GIVEN health is public WHEN another /api/v1 endpoint called without token THEN still 401")
    void otherApiEndpointsStillRequireToken() {
        var ex = assertThrows(HttpClientResponseException.class,
            () -> client.toBlocking().exchange(HttpRequest.GET("/api/v1/rosters/r-101"), String.class));

        assertEquals(HttpStatus.UNAUTHORIZED, ex.getStatus());
    }

    @Test
    @DisplayName("GIVEN unreachable database WHEN health requested THEN 503 Service Unavailable, database DOWN, no internals leaked")
    void healthReturns503WhenDatabaseIsDown() {
        // Port 1 is closed => immediate "connection refused" without needing Docker or mocks.
        Jdbi brokenJdbi = Jdbi.create("jdbc:postgresql://localhost:1/unreachable", "nobody", "nothing");
        var response = new HealthController(brokenJdbi).health();

        assertEquals(HttpStatus.SERVICE_UNAVAILABLE, response.getStatus());
        assertEquals("DOWN", response.body().status());
        assertEquals("DOWN", response.body().database());
        assertFalse(response.body().toString().contains("localhost"), "health body must not leak connection details");
    }
}
