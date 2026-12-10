package ua.cdu.edu.fotius.fspm.valorant.rank;

import io.micronaut.http.HttpRequest;
import io.micronaut.http.HttpStatus;
import io.micronaut.http.client.HttpClient;
import io.micronaut.http.client.annotation.Client;
import io.micronaut.test.extensions.junit5.annotation.MicronautTest;
import jakarta.inject.Inject;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import ua.cdu.edu.fotius.fspm.valorant.rank.infrastructure.rest.HealthController;

import static org.junit.jupiter.api.Assertions.*;

@MicronautTest
@DisplayName("GET /api/v1/health (rank-calculator-service)")
class HealthControllerTest {

    @Inject
    @Client("/")
    HttpClient client;

    @Test
    @DisplayName("GIVEN running service WHEN health requested THEN 200 OK with status UP")
    void healthReturns200() {
        var res = client.toBlocking().exchange(HttpRequest.GET("/api/v1/health"), HealthController.HealthDto.class);

        assertEquals(HttpStatus.OK, res.getStatus());
        assertNotNull(res.body());
        assertEquals("UP", res.body().status());
        assertEquals("rank-calculator-service", res.body().service());
    }
}
