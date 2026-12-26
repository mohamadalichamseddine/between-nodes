package expenses;

import com.fasterxml.jackson.databind.PropertyNamingStrategies.SnakeCaseStrategy;
import com.fasterxml.jackson.databind.annotation.JsonNaming;
import expenses.Decisions.NotWaiting;
import expenses.Decisions.OverBudget;
import expenses.Expenses.TooManyWaiting;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/** HTTP routes of expense-service (Spring Boot). It runs as 6 instances behind the API gateway. */
@RestController
class ExpenseController {
    @JsonNaming(SnakeCaseStrategy.class)
    record NewExpense(int employeeId, long amountCents, String description) {}

    @JsonNaming(SnakeCaseStrategy.class)
    record Manager(int managerId) {}

    @JsonNaming(SnakeCaseStrategy.class)
    record Raise(int managerId, long extraCents) {}

    @PostMapping("/teams/{teamId}/expenses")
    @ResponseStatus(HttpStatus.CREATED)
    Map<String, Object> submitExpense(@PathVariable int teamId, @RequestBody NewExpense body) {
        try {
            return Map.of("id", Expenses.submit(teamId, body.employeeId(), body.amountCents(), body.description()));
        } catch (TooManyWaiting e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "you already have 5 expenses waiting");
        }
    }

    @GetMapping("/expenses/{expenseId}")
    Map<String, Object> showExpense(@PathVariable long expenseId) {
        Map<String, Object> expense = Expenses.find(expenseId);
        if (expense == null) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "no such expense");
        return expense;
    }

    @PostMapping("/expenses/{expenseId}/approve")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void approveExpense(@PathVariable long expenseId, @RequestBody Manager body) {
        try {
            Decisions.approve(expenseId, body.managerId());
        } catch (NotWaiting e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "already decided");
        } catch (OverBudget e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "not enough budget left");
        }
    }

    @PostMapping("/expenses/{expenseId}/reject")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    void rejectExpense(@PathVariable long expenseId, @RequestBody Manager body) {
        try {
            Decisions.reject(expenseId, body.managerId());
        } catch (NotWaiting e) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "already decided");
        }
    }

    @PostMapping("/teams/{teamId}/budget/raise")
    Map<String, Object> raiseTeamBudget(@PathVariable int teamId, @RequestBody Raise body) {
        return Map.of("limit_cents", Budgets.raiseBudget(teamId, body.extraCents(), body.managerId()));
    }

    @GetMapping("/teams/{teamId}/report")
    Map<String, Object> teamReport(@PathVariable int teamId) {
        return Budgets.report(teamId);
    }
}
