"""HTTP routes of expense-service (FastAPI). It runs as 6 instances behind the API gateway."""
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from . import budgets, decisions, expenses

app = FastAPI()


class NewExpense(BaseModel):
    employee_id: int
    amount_cents: int
    description: str


class Manager(BaseModel):
    manager_id: int


class Raise(BaseModel):
    manager_id: int
    extra_cents: int


@app.post("/teams/{team_id}/expenses", status_code=201)
def submit_expense(team_id: int, body: NewExpense):
    try:
        return {"id": expenses.submit(team_id, body.employee_id, body.amount_cents, body.description)}
    except expenses.TooManyWaiting:
        raise HTTPException(409, "you already have 5 expenses waiting")


@app.get("/expenses/{expense_id}")
def show_expense(expense_id: int):
    expense = expenses.find(expense_id)
    if expense is None:
        raise HTTPException(404, "no such expense")
    return expense


@app.post("/expenses/{expense_id}/approve", status_code=204)
def approve_expense(expense_id: int, body: Manager):
    try:
        decisions.approve(expense_id, body.manager_id)
    except decisions.NotWaiting:
        raise HTTPException(409, "already decided")
    except decisions.OverBudget:
        raise HTTPException(409, "not enough budget left")


@app.post("/expenses/{expense_id}/reject", status_code=204)
def reject_expense(expense_id: int, body: Manager):
    try:
        decisions.reject(expense_id, body.manager_id)
    except decisions.NotWaiting:
        raise HTTPException(409, "already decided")


@app.post("/teams/{team_id}/budget/raise")
def raise_team_budget(team_id: int, body: Raise):
    return {"limit_cents": budgets.raise_budget(team_id, body.extra_cents, body.manager_id)}


@app.get("/teams/{team_id}/report")
def team_report(team_id: int):
    return budgets.report(team_id)
