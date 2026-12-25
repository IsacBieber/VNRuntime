package local.vnruntime.host;

import java.io.*;

public final class RuleProbe {
    public static void main(String[] args) throws IOException {
        try (BufferedReader input = new BufferedReader(new InputStreamReader(System.in, "UTF-8"))) {
            for (String line; (line = input.readLine()) != null;) {
                String[] parts = line.split(" ");
                long v = Rules.lookup(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]));
                System.out.println(v);
            }
        }
    }
}
