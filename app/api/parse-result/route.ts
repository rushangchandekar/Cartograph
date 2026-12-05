import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";

export async function GET() {
    try {
        // Try multiple possible paths
        const possiblePaths = [
            path.join(process.cwd(), "parser", "output.json"),
            path.resolve("parser/output.json"),
        ];

        let outputPath = "";
        for (const p of possiblePaths) {
            console.log("[api/parse-result] Trying:", p, "Exists:", fs.existsSync(p));
            if (fs.existsSync(p)) {
                outputPath = p;
                break;
            }
        }

        if (!outputPath) {
            return NextResponse.json(
                { error: "Parse result not found. Run the parser first.", tried: possiblePaths },
                { status: 404 }
            );
        }

        console.log("[api/parse-result] Using:", outputPath);

        const content = fs.readFileSync(outputPath, "utf-8");
        const data = JSON.parse(content);

        return NextResponse.json(data);
    } catch (error) {
        console.error("[api/parse-result] Error:", error);
        return NextResponse.json(
            { error: "Failed to read parse result" },
            { status: 500 }
        );
    }
}