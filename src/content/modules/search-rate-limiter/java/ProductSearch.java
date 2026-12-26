package publicapi;

import com.mongodb.client.MongoClient;
import com.mongodb.client.model.Filters;
import com.mongodb.client.model.Projections;
import com.mongodb.client.model.Sorts;
import java.util.ArrayList;
import java.util.List;
import org.bson.Document;
import org.springframework.stereotype.Repository;

@Repository
class ProductSearch {
    private final MongoClient mongo;

    ProductSearch(MongoClient mongo) {
        this.mongo = mongo;
    }

    List<Document> find(String q) {
        List<Document> found = mongo.getDatabase("search").getCollection("products")
                .find(Filters.text(q))
                .projection(Projections.metaTextScore("score"))
                .sort(Sorts.metaTextScore("score"))
                .limit(20)
                .into(new ArrayList<>());
        found.forEach(product -> product.put("_id", product.get("_id").toString()));
        return found;
    }
}
