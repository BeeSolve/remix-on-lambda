import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";

import { requireEnv } from "./environment.ts";

const tableName = requireEnv({ name: "TABLE_NAME" });
const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));

export interface Entry {
  readonly author: string;
  readonly text: string;
  readonly createdAt: string;
}

export async function listEntries(): Promise<Array<Entry>> {
  const result = await client.send(
    new QueryCommand({
      TableName: tableName,
      KeyConditionExpression: "pk = :pk",
      ExpressionAttributeValues: { ":pk": "ENTRY" },
      ScanIndexForward: false,
      Limit: 20,
    }),
  );
  return (result.Items ?? []).filter(isEntry);
}

export async function addEntry(props: {
  readonly author: string;
  readonly text: string;
}): Promise<void> {
  const createdAt = new Date().toISOString();
  await client.send(
    new PutCommand({
      TableName: tableName,
      Item: {
        pk: "ENTRY",
        sk: `${createdAt}#${crypto.randomUUID()}`,
        author: props.author,
        text: props.text,
        createdAt,
      },
    }),
  );
}

function isEntry(item: Record<string, unknown>): item is Record<string, unknown> & Entry {
  return (
    typeof item.author === "string" &&
    typeof item.text === "string" &&
    typeof item.createdAt === "string"
  );
}
