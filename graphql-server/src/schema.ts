// GraphQL contract served by the private Fargate server.
// Subscriptions (taskChanged) are delivered by the Lambda WebSocket functions in /backend
// (see docs/01-architecture.md), so they are not executed here.
export const typeDefs = /* GraphQL */ `
  enum TaskStatus {
    TODO
    IN_PROGRESS
    DONE
  }

  enum Priority {
    LOW
    MEDIUM
    HIGH
  }

  type Task {
    id: ID!
    title: String!
    description: String
    status: TaskStatus!
    priority: Priority!
    "ISO date (YYYY-MM-DD)"
    dueDate: String
    createdAt: String!
    updatedAt: String!
  }

  type TaskStats {
    total: Int!
    todo: Int!
    inProgress: Int!
    done: Int!
    overdue: Int!
  }

  type Health {
    status: String!
    database: String!
    version: String!
  }

  type Query {
    health: Health!
    tasks(status: TaskStatus): [Task!]!
    task(id: ID!): Task
    "today = caller's local date (YYYY-MM-DD) for overdue calculation; defaults to the DB date"
    taskStats(today: String): TaskStats!
  }

  input CreateTaskInput {
    title: String!
    description: String
    priority: Priority
    dueDate: String
  }

  input UpdateTaskInput {
    title: String
    description: String
    priority: Priority
    dueDate: String
  }

  type Mutation {
    createTask(input: CreateTaskInput!): Task!
    updateTask(id: ID!, input: UpdateTaskInput!): Task
    updateTaskStatus(id: ID!, status: TaskStatus!): Task
    deleteTask(id: ID!): Boolean!
  }
`;
